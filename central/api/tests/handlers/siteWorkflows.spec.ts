import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { CreateUserPoolClientCommand, DeleteUserPoolClientCommand } from '@aws-sdk/client-cognito-identity-provider';
import { GetCommand, PutCommand, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';
import { claimSignup, createSignup } from '../../src/handlers/signup';
import {
  approveSite, createOperator, createSite, deleteSite, getSite, listSites, rotateSecret, updateSite,
} from '../../src/handlers/sites';
import { makeCtx, makeMocks, ROLES } from '../helpers';

const registration = { name: 'North', contact: 'north@example.org' };
const key = { siteId: 'north' };
const coordinator = makeCtx({ role: ROLES.coordinator, pathParams: key, body: registration });
const active = { ...registration, ...key, status: 'active', cognitoClientId: 'client-1' };
const unclaimed = { ...active, pendingSecret: 'first-secret', claimTokenHash: 'internal' };

function event(fields: Partial<APIGatewayProxyEventV2>): APIGatewayProxyEventV2 {
  return fields as APIGatewayProxyEventV2;
}

describe('site registration', () => {
  it('recovers from an approval write failure and delivers only the successful credentials once', async () => {
    const { ddb, cognito, deps } = makeMocks();
    ddb.on(PutCommand).resolves({});
    const accepted = await createSignup(event({ body: JSON.stringify(registration) }), deps);
    const { siteId, claimToken } = JSON.parse(accepted.body);
    const pending = ddb.commandCalls(PutCommand)[0].args[0].input.Item!;
    const ctx = makeCtx({ role: ROLES.coordinator, pathParams: { siteId } });
    const claim = () => claimSignup(event({
      pathParameters: { siteId }, headers: { 'x-signup-token': claimToken },
    }), deps);
    ddb.on(GetCommand, { Key: { siteId } }).resolves({ Item: pending });
    cognito.on(CreateUserPoolClientCommand)
      .resolvesOnce({ UserPoolClient: { ClientId: 'orphan', ClientSecret: 'unused' } })
      .resolves({ UserPoolClient: { ClientId: 'retry', ClientSecret: 'second-secret' } });
    cognito.on(DeleteUserPoolClientCommand).resolves({});
    let stored = pending;
    ddb.on(UpdateCommand).rejectsOnce('write unavailable').callsFake(input => {
      const values = input.ExpressionAttributeValues;
      stored = { ...pending, status: values[':a'], cognitoClientId: values[':c'], pendingSecret: values[':p'] };
      return { Attributes: stored };
    });

    await expect(approveSite(ctx, deps)).rejects.toThrow('write unavailable');
    expect(cognito.commandCalls(DeleteUserPoolClientCommand).map(call => call.args[0].input.ClientId))
      .toEqual(['orphan']);
    expect(JSON.parse((await claim()).body)).toEqual({ status: 'pending' });

    const approved = await approveSite(ctx, deps);
    expect(JSON.parse(approved.body)).toEqual({
      ...registration, siteId, createdBy: 'signup', createdAt: deps.now(), status: 'active', cognitoClientId: 'retry',
    });
    expect(ddb.commandCalls(UpdateCommand)[1].args[0].input).toMatchObject({
      Key: { siteId }, ConditionExpression: '#s = :pending', ExpressionAttributeValues: { ':pending': 'pending' },
    });
    ddb.on(GetCommand).resolves({ Item: stored });
    await expect(approveSite(ctx, deps)).rejects.toMatchObject({ statusCode: 409, code: 'NOT_PENDING' });
    expect(cognito.commandCalls(CreateUserPoolClientCommand)).toHaveLength(2);
    expect(cognito.commandCalls(DeleteUserPoolClientCommand)).toHaveLength(1);

    ddb.on(UpdateCommand).resolves({});
    expect(JSON.parse((await claim()).body)).toEqual({
      status: 'active', cognitoClientId: 'retry', clientSecret: 'second-secret',
    });
    expect(ddb.commandCalls(UpdateCommand)[2].args[0].input).toMatchObject({
      Key: { siteId }, UpdateExpression: 'REMOVE pendingSecret, claimTokenHash',
    });
    ddb.on(GetCommand).resolves({ Item: JSON.parse(approved.body) });
    await expect(claim()).rejects.toMatchObject({ statusCode: 403 });
    expect(ddb.commandCalls(UpdateCommand)).toHaveLength(3);
  });

  it('never exposes unclaimed credentials in coordinator reads or edits', async () => {
    const { ddb, deps } = makeMocks();
    ddb.on(GetCommand).resolves({ Item: unclaimed });
    ddb.on(ScanCommand).resolvesOnce({}).resolves({ Items: [unclaimed] });
    ddb.on(UpdateCommand).resolves({ Attributes: { ...unclaimed, name: 'New name' } });
    expect(JSON.parse((await listSites(coordinator, deps)).body)).toEqual([]);
    expect(JSON.parse((await listSites(coordinator, deps)).body)).toEqual([active]);
    expect(JSON.parse((await getSite(coordinator, deps)).body)).toEqual(active);
    const edit = makeCtx({ role: ROLES.coordinator, pathParams: key, body: { name: 'New name' } });
    expect(JSON.parse((await updateSite(edit, deps)).body)).toEqual({ ...active, name: 'New name' });
  });

  it('retires an unclaimed signup secret on rotation and returns only the new credentials', async () => {
    const { ddb, cognito, deps } = makeMocks();
    ddb.on(GetCommand).resolves({ Item: unclaimed });
    ddb.on(UpdateCommand).resolves({});
    cognito.on(CreateUserPoolClientCommand).resolves({
      UserPoolClient: { ClientId: 'rotated', ClientSecret: 'new-secret' },
    });
    cognito.on(DeleteUserPoolClientCommand).resolves({});
    expect(JSON.parse((await rotateSecret(coordinator, deps)).body)).toEqual({
      ...active, cognitoClientId: 'rotated', clientSecret: 'new-secret',
    });
    expect(ddb.commandCalls(UpdateCommand)[0].args[0].input).toMatchObject({
      Key: key, UpdateExpression: 'SET cognitoClientId = :c REMOVE pendingSecret, claimTokenHash',
      ExpressionAttributeValues: { ':c': 'rotated' },
    });
  });

  it('reports a missing site response without rolling back a committed approval', async () => {
    const { ddb, cognito, deps } = makeMocks();
    ddb.on(GetCommand).resolves({ Item: { ...key, status: 'pending' } });
    cognito.on(CreateUserPoolClientCommand).resolves({
      UserPoolClient: { ClientId: 'approved', ClientSecret: 'claim-once' },
    });
    ddb.on(UpdateCommand).resolves({});
    await expect(approveSite(coordinator, deps)).rejects.toThrow('missing site attributes');
    expect(cognito.commandCalls(DeleteUserPoolClientCommand)).toHaveLength(0);
  });

  it('rejects a missing signup ID before asking DynamoDB for an empty key', async () => {
    const { ddb, deps } = makeMocks();
    await expect(claimSignup(event({}), deps)).rejects.toMatchObject({ statusCode: 400 });
    expect(ddb.calls()).toHaveLength(0);
  });

  it('rejects a missing header without consuming an approved signup', async () => {
    const { ddb, deps } = makeMocks();
    ddb.on(GetCommand).resolves({ Item: unclaimed });
    await expect(claimSignup(event({ pathParameters: key }), deps))
      .rejects.toMatchObject({ statusCode: 403 });
    expect(ddb.commandCalls(UpdateCommand)).toHaveLength(0);
  });
});

describe('provisioning failures', () => {
  for (const operation of [createSite, approveSite, rotateSecret]) {
    it.each([{}, { ClientId: 'incomplete' }])(
      operation.name + ' refuses incomplete Cognito credentials %j',
      async client => {
        const { ddb, cognito, deps } = makeMocks();
        ddb.on(GetCommand).resolves({ Item: operation === approveSite ? { ...key, status: 'pending' } : active });
        ddb.on(UpdateCommand).resolves({});
        ddb.on(PutCommand).resolves({});
        cognito.on(CreateUserPoolClientCommand).resolves({ UserPoolClient: client });
        cognito.on(DeleteUserPoolClientCommand).resolves({});
        await expect(operation(coordinator, deps)).rejects.toThrow('incomplete client credentials');
        expect(ddb.commandCalls(PutCommand)).toHaveLength(0);
        expect(ddb.commandCalls(UpdateCommand)).toHaveLength(0);
        expect(cognito.commandCalls(DeleteUserPoolClientCommand).map(call => call.args[0].input.ClientId))
          .toEqual('ClientId' in client ? ['incomplete'] : []);
      },
    );
  }
});

describe('site administration', () => {
  it.each([ROLES.machine('client-1'), ROLES.operator('north')])('blocks %j even for its own site', async role => {
    const { ddb, cognito, deps } = makeMocks();
    const ctx = makeCtx({ role, pathParams: key, body: { ...registration, email: registration.contact } });
    for (const action of [createSite, listSites, getSite, updateSite, rotateSecret, approveSite, createOperator, deleteSite]) {
      await expect(action(ctx, deps)).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(ddb.calls()).toHaveLength(0);
    expect(cognito.calls()).toHaveLength(0);
  });

  it('rejects invalid operator email and missing registrations without provisioning', async () => {
    const { ddb, cognito, deps } = makeMocks();
    const ctx = makeCtx({ role: ROLES.coordinator, pathParams: key, body: { email: 'bad' } });
    await expect(createOperator(ctx, deps)).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_BODY' });
    expect(ddb.calls()).toHaveLength(0);
    ddb.on(GetCommand).resolves({});
    await expect(approveSite(coordinator, deps)).rejects.toMatchObject({ statusCode: 404, code: 'SITE_NOT_FOUND' });
    expect(cognito.calls()).toHaveLength(0);
  });
});
