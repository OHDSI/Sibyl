import scenario from '../../shared/tests/fixtures/submission.v1.json';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, PreTokenGenerationTriggerEvent } from 'aws-lambda';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { S3Client, GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { handler } from '../src/index';
import { preTokenGen } from '../src/preTokenGen';
import type { HandlerResult } from '../src/lib/http';

// Environment and SDK clients are read once on Lambda cold start.
const sign = vi.hoisted(() => {
  vi.stubEnv('SITES_TABLE', 'Sites');
  vi.stubEnv('STUDIES_TABLE', 'Studies');
  vi.stubEnv('SUBMISSIONS_TABLE', 'Submissions');
  vi.stubEnv('ARTIFACT_BUCKET', 'artifacts');
  return vi.fn();
});
vi.mock('@aws-sdk/s3-request-presigner', () => ({ getSignedUrl: sign }));

const ddb = mockClient(DynamoDBDocumentClient);
const s3 = mockClient(S3Client);
const coordinator = { 'cognito:groups': '[coordinator]', sub: 'alice' };
const operator = { 'cognito:groups': '[site-operator]', sub: 'bob', siteId: 'north' };

beforeEach(() => {
  ddb.reset();
  s3.reset();
  sign.mockReset().mockImplementation(async (_, command) => 'https://example.test/' + command.input.Key);
});

afterAll(() => {
  ddb.restore();
  s3.restore();
  vi.unstubAllEnvs();
});

type Request = {
  claims?: Record<string, string>;
  pathParameters?: Record<string, string>;
  headers?: Record<string, string>;
  body?: string;
  isBase64Encoded?: boolean;
};

async function request(routeKey: string, { claims, ...params }: Request = {}) {
  const event = {
    routeKey,
    requestContext: claims ? { authorizer: { jwt: { claims } } } : {},
    ...params,
  } as APIGatewayProxyEventV2WithJWTAuthorizer;
  const response = await handler(event) as HandlerResult;
  expect(response.headers['content-type']).toBe('application/json');
  return { status: response.statusCode, body: JSON.parse(response.body) };
}

describe('Lambda entry point', () => {
  it('serves health without a token but requires an identity for the catalog', async () => {
    expect(await request('GET /health')).toEqual({ status: 200, body: { ok: true } });
    expect(await request('GET /studies')).toMatchObject({
      status: 401, body: { error: { code: 'UNAUTHORIZED' } },
    });
    expect(ddb.calls()).toHaveLength(0);
  });

  it.each(['POST /signup', 'POST /studies'])('rejects empty or malformed JSON on %s before writing', async route => {
    for (const body of [undefined, '{']) {
      const result = await request(route, { claims: route === 'POST /signup' ? undefined : coordinator, body });
      expect(result).toMatchObject({ status: 400, body: { error: { code: 'INVALID_BODY' } } });
    }
    expect(ddb.calls()).toHaveLength(0);
  });

  it('lets a newly registered site poll with the returned token and stores no plaintext token', async () => {
    ddb.on(PutCommand).resolves({});
    const signup = { name: 'Hôpital Nord', contact: 'admin@example.test' };
    const result = await request('POST /signup', {
      body: Buffer.from(JSON.stringify(signup)).toString('base64'), isBase64Encoded: true,
    });
    expect(result.status).toBe(201);
    const { siteId, claimToken } = result.body;
    const saved = ddb.commandCalls(PutCommand)[0].args[0].input;
    expect(saved).toMatchObject({
      TableName: 'Sites', Item: { ...signup, siteId, status: 'pending', claimTokenHash: expect.any(String) },
    });
    expect(JSON.stringify(saved.Item)).not.toContain(claimToken);
    ddb.on(GetCommand, { Key: { siteId } }).resolves({ Item: saved.Item });
    const poll = (token: string) => request('GET /signup/{siteId}', {
      pathParameters: { siteId }, headers: { 'X-Signup-Token': token },
    });
    expect(await poll('not-the-token')).toMatchObject({ status: 403 });
    expect(await poll(claimToken)).toEqual({ status: 200, body: { status: 'pending' } });
  });

  it.each(['north', undefined])('uses the site claim from the Cognito trigger for site %s', async siteId => {
    const trigger = {
      request: { userAttributes: siteId ? { 'custom:siteId': siteId } : {} }, response: {},
    } as PreTokenGenerationTriggerEvent;
    const { response } = await preTokenGen(trigger);
    const claims = {
      sub: 'bob', 'cognito:groups': '[site-operator]',
      ...response.claimsOverrideDetails?.claimsToAddOrOverride,
    };
    ddb.on(QueryCommand).resolves({ Items: [{ siteId: 'north', PK: 'internal', version: 2 }] });
    const result = await request('GET /sites/{siteId}/submissions', { claims, pathParameters: { siteId: 'north' } });
    if (!siteId) {
      expect(result.status).toBe(403);
      expect(ddb.calls()).toHaveLength(0);
      return;
    }
    expect(result).toEqual({ status: 200, body: [{ siteId: 'north', version: 2 }] });
    expect(ddb.commandCalls(QueryCommand)[0].args[0].input).toMatchObject({
      TableName: 'Submissions', IndexName: 'bySite', ExpressionAttributeValues: { ':pk': 'SITE#north' },
    });
  });
});

describe('study publication', () => {
  const pathParameters = { studyId: 'st1' };
  const draft = {
    ...pathParameters, status: 'draft', name: 'Original',
    strategusKey: 'studies/st1/strategus.json', renvLockKey: 'studies/st1/renv.lock',
  };

  it('applies only editable fields from a base64 draft patch', async () => {
    const changes = { name: 'Étude', version: 'v2' };
    ddb.on(GetCommand).resolves({ Item: draft });
    ddb.on(UpdateCommand).resolves({ Attributes: { ...draft, ...changes } });
    const result = await request('PATCH /studies/{studyId}', {
      claims: coordinator, pathParameters, isBase64Encoded: true,
      body: Buffer.from(JSON.stringify({ ...changes, status: 'published' })).toString('base64'),
    });
    expect(result).toEqual({ status: 200, body: { ...draft, ...changes } });
    const write = ddb.commandCalls(UpdateCommand)[0].args[0].input;
    expect(write.Key).toEqual(pathParameters);
    expect(write.ExpressionAttributeNames).toEqual({ '#name': 'name', '#version': 'version' });
    expect(write.ExpressionAttributeValues).toEqual({ ':name': 'Étude', ':version': 'v2' });
  });

  it('withholds the package until both artifacts are available and publication succeeds', async () => {
    const published = { ...draft, status: 'published' };
    const publish = () => request('POST /studies/{studyId}/publish', { claims: coordinator, pathParameters });
    const download = () => request('GET /studies/{studyId}/package', { claims: operator, pathParameters });
    ddb.on(GetCommand).resolves({ Item: draft });
    s3.on(HeadObjectCommand, { Key: draft.strategusKey }).resolves({});
    s3.on(HeadObjectCommand, { Key: draft.renvLockKey }).rejectsOnce('missing').resolves({});
    expect(await publish()).toMatchObject({ status: 409, body: { error: { code: 'STUDY_ARTIFACTS_MISSING' } } });
    expect(ddb.commandCalls(UpdateCommand)).toHaveLength(0);
    expect((await download()).status).toBe(403);
    expect(sign).not.toHaveBeenCalled();

    ddb.on(UpdateCommand).resolves({ Attributes: published });
    expect(await publish()).toEqual({ status: 200, body: published });
    ddb.on(GetCommand).resolves({ Item: published });
    expect(await download()).toEqual({
      status: 200, body: {
        studyId: 'st1', strategusUrl: 'https://example.test/' + draft.strategusKey,
        renvLockUrl: 'https://example.test/' + draft.renvLockKey,
      },
    });
    expect(sign).toHaveBeenCalledTimes(2);
    for (const [, command, options] of sign.mock.calls) {
      expect(command).toBeInstanceOf(GetObjectCommand);
      expect(command.input.Bucket).toBe('artifacts');
      expect(options.expiresIn).toBe(900);
    }
  });
});

describe('submission version reservations', () => {
  const initiate = () => request('POST /studies/{studyId}/submissions', {
    claims: operator, pathParameters: { studyId: 'st1' },
    body: JSON.stringify({ files: [{ filename: 'results.db.gz' }] }),
  });
  const collision = { name: 'ConditionalCheckFailedException', message: 'already reserved' };

  beforeEach(() => {
    ddb.on(GetCommand).resolves({ Item: { status: 'published' } });
  });

  it('re-reads the latest version after a concurrent write and signs only the winning key', async () => {
    ddb.on(QueryCommand).resolvesOnce({}).resolves({ Items: [{ version: 1 }] });
    ddb.on(PutCommand).rejectsOnce(collision).resolves({});
    const result = await initiate();
    const key = 'submissions/st1/north/2/results.db.gz';
    expect(result).toMatchObject({
      status: 201, body: { version: 2, submittedBy: 'user:bob', urls: [{ url: 'https://example.test/' + key }] },
    });
    const writes = ddb.commandCalls(PutCommand).map(call => call.args[0].input);
    expect(writes.map(write => write.Item?.SK)).toEqual(['SITE#north#V#1', 'SITE#north#V#2']);
    expect(writes.every(write => write.ConditionExpression === 'attribute_not_exists(SK)')).toBe(true);
    expect(sign).toHaveBeenCalledOnce();
    const [, command, options] = sign.mock.calls[0];
    expect(command).toBeInstanceOf(PutObjectCommand);
    expect(command.input).toEqual({ Bucket: 'artifacts', Key: key });
    expect(options.expiresIn).toBe(900);
  });

  it('returns a retryable conflict after five lost races without issuing upload URLs', async () => {
    ddb.on(QueryCommand).resolves({});
    ddb.on(PutCommand).rejects(collision);
    expect(await initiate()).toMatchObject({ status: 409, body: { error: { code: 'VERSION_CONFLICT' } } });
    expect(ddb.commandCalls(PutCommand)).toHaveLength(5);
    expect(sign).not.toHaveBeenCalled();
  });

  it('does not retry or expose internal details for unrelated write failures', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      ddb.on(QueryCommand).resolves({});
      ddb.on(PutCommand).rejects('internal table failure');
      expect(await initiate()).toEqual({ status: 500, body: { error: { code: 'INTERNAL', message: 'internal error' } } });
      expect(ddb.commandCalls(PutCommand)).toHaveLength(1);
      expect(sign).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
});

describe('catalog and submission error contracts', () => {
  it.each([
    ['POST /studies', { name: 'Missing version' }],
    ['PATCH /studies/{studyId}', { status: 'published' }],
    ['POST /studies/{studyId}/submissions', { files: [{ filename: 'results.csv' }] }],
  ] as const)('rejects invalid %s payloads before any database access', async (route, body) => {
    const response = await request(route, {
      claims: route.endsWith('submissions') ? operator : coordinator,
      pathParameters: { studyId: 'st1' }, body: JSON.stringify(body),
    });
    expect(response).toMatchObject({ status: 400, body: { error: { code: 'INVALID_BODY' } } });
    expect(ddb.calls()).toHaveLength(0);
  });

  it.each([coordinator, { client_id: 'unregistered' }])('refuses submissions without a bound site (%j)', async claims => {
    ddb.on(GetCommand).resolves({ Item: { status: 'published' } });
    ddb.on(QueryCommand).resolves({ Items: [] });
    const result = await request('POST /studies/{studyId}/submissions', {
      claims, pathParameters: { studyId: 'st1' }, body: JSON.stringify({ files: [{ filename: 'results.db' }] }),
    });
    expect(result.status).toBe(403);
    expect(ddb.commandCalls(PutCommand)).toHaveLength(0);
    expect(sign).not.toHaveBeenCalled();
  });

  it('distinguishes missing studies from unpublished studies without returning draft data', async () => {
    ddb.on(GetCommand).resolvesOnce({ Item: { status: 'draft', name: 'Sensitive draft' } }).resolves({});
    const params = { claims: operator, pathParameters: { studyId: 'st1' } };
    const hidden = await request('GET /studies/{studyId}', params);
    expect(hidden.status).toBe(403);
    expect(hidden.body).not.toHaveProperty('name');
    expect((await request('GET /studies/{studyId}', params)).status).toBe(404);
    expect(await request('POST /studies/{studyId}/submissions', {
      ...params, body: JSON.stringify({ files: [{ filename: 'results.db' }] }),
    })).toMatchObject({ status: 404, body: { error: { code: 'STUDY_NOT_FOUND' } } });
  });

  it.each(['GET /submissions/{subId}', 'POST /submissions/{subId}/complete'])(
    'distinguishes malformed from missing identifiers on %s', async route => {
      const lookup = (subId: string) => request(route, { claims: operator, pathParameters: { subId } });
      expect(await lookup('st1')).toMatchObject({ status: 400, body: { error: { code: 'INVALID_SUBID' } } });
      expect(ddb.calls()).toHaveLength(0);
      ddb.on(GetCommand).resolves({});
      expect(await lookup('st1__north__2')).toMatchObject({
        status: 404, body: { error: { code: 'SUBMISSION_NOT_FOUND' } },
      });
      expect(ddb.commandCalls(UpdateCommand)).toHaveLength(0);
      expect(s3.calls()).toHaveLength(0);
      expect(sign).not.toHaveBeenCalled();
    },
  );

  it.each([operator, coordinator])('returns empty lists when there are no records for %j', async claims => {
    ddb.on(QueryCommand).resolves({});
    ddb.on(ScanCommand).resolves({});
    for (const route of ['GET /studies', 'GET /studies/{studyId}/submissions', 'GET /sites/{siteId}/submissions']) {
      expect(await request(route, { claims, pathParameters: { studyId: 'st1', siteId: 'north' } }))
        .toEqual({ status: 200, body: [] });
    }
  });
});

it('serves the Network package and persists a single completion once the reserved upload exists', async () => {
  const claims = { client_id: 'north-client' };
  const pathParameters = { studyId: 'incidence' };
  ddb.on(GetCommand, { TableName: 'Studies', Key: pathParameters }).resolves({ Item: scenario.study });
  ddb.on(QueryCommand, { TableName: 'Sites', IndexName: 'byClientId' }).resolves({ Items: [{ siteId: 'north' }] });
  ddb.on(QueryCommand, { TableName: 'Submissions' }).resolves({ Items: [{ version: 2 }] });
  ddb.on(PutCommand).resolves({});

  expect(await request('GET /studies/{studyId}/package', { claims, pathParameters }))
    .toEqual({ status: 200, body: scenario.package });
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date(scenario.pending.submittedAt));
    expect(await request('POST /studies/{studyId}/submissions', {
      claims, pathParameters, body: JSON.stringify(scenario.reserve),
    })).toEqual({ status: 201, body: scenario.pending });
  } finally {
    vi.useRealTimers();
  }

  const key = { PK: 'STUDY#incidence', SK: 'SITE#north#V#3' };
  const saved = ddb.commandCalls(PutCommand)[0].args[0].input.Item!;
  const { urls: _urls, ...pending } = scenario.pending;
  expect(saved).toEqual({ ...pending, ...key, GSI1PK: 'SITE#north', GSI1SK: 'STUDY#incidence#V#3' });
  ddb.on(GetCommand, { TableName: 'Submissions', Key: key }).resolves({ Item: saved });
  s3.on(HeadObjectCommand, { Bucket: 'artifacts', Key: saved.files[0].s3Key })
    .rejectsOnce('missing').resolves({ ContentLength: 512, ETag: '"fixture-etag"' });
  const complete = () => request('POST /submissions/{subId}/complete', {
    claims, pathParameters: { subId: 'incidence__north__3' },
  });
  expect(await complete()).toMatchObject({ status: 409, body: { error: { code: 'UPLOAD_INCOMPLETE' } } });
  expect(ddb.commandCalls(UpdateCommand)).toHaveLength(0);

  ddb.on(UpdateCommand, { TableName: 'Submissions', Key: key, ReturnValues: 'ALL_NEW' })
    .callsFake(({ ExpressionAttributeValues: values }) => ({
      Attributes: { ...saved, status: values[':complete'], files: values[':files'] },
    }));
  expect(await complete()).toEqual({ status: 200, body: scenario.complete });
  expect(ddb.commandCalls(PutCommand)).toHaveLength(1);
  expect(ddb.commandCalls(UpdateCommand)).toHaveLength(1);
});
