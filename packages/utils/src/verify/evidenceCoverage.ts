import { EVIDENCE_SATISFIED_BY } from '@lobechat/const/verify';
import type { RequiredEvidenceSpec, VerifyEvidenceType } from '@lobechat/types';

import { isExecutionEvidence } from './terminalEvidence';

export interface CoverageEvidence {
  metadata?: unknown;
  type: VerifyEvidenceType;
}

/**
 * Which required evidence types are still missing for a criterion — pure, so the
 * structural gate is unit-testable without a database. Returns `[]` when the
 * item declares no evidence requirement (nothing to gate on).
 *
 * A spec with `provenance: 'execution'` is matched only against evidence that
 * can stand for a real command run ({@link isExecutionEvidence}): format
 * compatibility says the attachment has the right shape, never that anything
 * ran, so an authored example or a bare text log does not cover it.
 */
export const coverageGaps = (
  required: RequiredEvidenceSpec[] | undefined,
  evidence: CoverageEvidence[],
): VerifyEvidenceType[] => {
  if (!required?.length) return [];
  const all = new Set(evidence.map((e) => e.type));
  const executed = new Set(evidence.filter(isExecutionEvidence).map((e) => e.type));
  const gaps = new Set<VerifyEvidenceType>();
  for (const spec of required) {
    const present = spec.provenance === 'execution' ? executed : all;
    if (
      !present.has(spec.type) &&
      !EVIDENCE_SATISFIED_BY[spec.type]?.some((alt) => present.has(alt))
    )
      gaps.add(spec.type);
  }
  return [...gaps];
};

/** The gap types that are missing because no real execution backs them. */
export const executionGapTypes = (
  required: RequiredEvidenceSpec[] | undefined,
  gaps: VerifyEvidenceType[],
): VerifyEvidenceType[] =>
  gaps.filter((type) =>
    required?.some((spec) => spec.type === type && spec.provenance === 'execution'),
  );
