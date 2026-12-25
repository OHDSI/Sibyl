import type { Revision } from './index.ts'

export interface RegisteredStudy extends Revision {
  name: string
  environmentSha256?: string
}
const registry = 'sibyl:study-revisions'
export function revisions(): RegisteredStudy[] {
  try {
    const records = JSON.parse(localStorage.getItem(registry) ?? '[]')
    return Array.isArray(records) ? records.filter(r => typeof r?.revision === 'string' && typeof r.name === 'string') : []
  } catch {
    return []
  }
}
export function registerStudy(study: RegisteredStudy & { files?: Record<string, string>, environment?: string }) {
  const { studyId, revision, specificationSha256, name } = study
  const environmentSha256 = study.environment ? study.files?.[study.environment] : study.environmentSha256
  const records = revisions()
  const prior = records.find(r => r.studyId === studyId && r.revision === revision)
  if (prior && prior.specificationSha256 !== specificationSha256) throw Error('Conflicting study revision')
  if (!prior) {
    localStorage.setItem(registry, JSON.stringify([...records, {studyId, revision, specificationSha256, name, environmentSha256}]))
  }
}
export const runKey = 'sibyl:last-run'
