export type WeightedCriterion = {
  key: string;
  kind: 'numeric' | 'pass_fail' | 'labeled';
  weight: number;
  scale?: { min: number; max: number; step: number };
  options?: { id: string; value: number }[];
  normalization_min?: number | null;
  normalization_max?: number | null;
};

type Ratio = { n: bigint; d: bigint };
const add = (a: Ratio, b: Ratio): Ratio => ({ n: a.n * b.d + b.n * a.d, d: a.d * b.d });
const mul = (a: Ratio, b: Ratio): Ratio => ({ n: a.n * b.n, d: a.d * b.d });
const div = (a: Ratio, b: Ratio): Ratio => ({ n: a.n * b.d, d: a.d * b.n });
const sub = (a: Ratio, b: Ratio): Ratio => add(a, { n: -b.n, d: b.d });

function decimal(value: number): Ratio {
  if (!Number.isFinite(value)) throw new Error('Invalid score');
  const match = value.toString().match(/^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i);
  if (!match) throw new Error('Invalid score');
  const digits = `${match[2]}${match[3] ?? ''}`;
  const shift = Number(match[4] ?? 0) - (match[3]?.length ?? 0);
  const signed = BigInt(digits) * (match[1] ? -1n : 1n);
  return shift >= 0
    ? { n: signed * 10n ** BigInt(shift), d: 1n }
    : { n: signed, d: 10n ** BigInt(-shift) };
}

export function weightedPreview(criteria: WeightedCriterion[], scores: Record<string, string>): string | null {
  try {
    let numerator: Ratio = { n: 0n, d: 1n };
    let denominator: Ratio = { n: 0n, d: 1n };
    for (const criterion of criteria) {
      const answer = scores[criterion.key];
      if (!answer) continue;
      if (answer === 'not_applicable' || answer === 'unable_to_verify') return null;
      let normalized: Ratio;
      if (criterion.kind === 'pass_fail') {
        normalized = decimal(answer === 'pass' ? 100 : 0);
      } else {
        const lower = criterion.kind === 'numeric' ? criterion.scale?.min : criterion.normalization_min;
        const upper = criterion.kind === 'numeric' ? criterion.scale?.max : criterion.normalization_max;
        const selected = criterion.kind === 'numeric'
          ? Number(answer)
          : criterion.options?.find((option) => option.id === answer)?.value;
        if (lower == null || upper == null || selected == null || upper <= lower || selected < lower || selected > upper) return null;
        normalized = mul(decimal(100), div(sub(decimal(selected), decimal(lower)), sub(decimal(upper), decimal(lower))));
      }
      const weight = decimal(criterion.weight);
      numerator = add(numerator, mul(weight, normalized));
      denominator = add(denominator, weight);
    }
    if (denominator.n === 0n) return null;
    const total = div(numerator, denominator);
    const cents = (total.n * 200n + total.d) / (2n * total.d);
    return `${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')}`;
  } catch {
    return null;
  }
}
