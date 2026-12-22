export interface MentionCandidate {
  id: string;
  insert: string;
  label: string;
  kind: 'everyone' | 'agent' | 'father';
  status: string;
  statusLabel: string;
  color: string;
  sub: string;
  active: boolean;
  aliases?: string[];
}

export interface MentionTrigger {
  start: number;
  end: number;
  query: string;
}

export function normalizeMentionText(t: string): string {
  return t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, ' ');
}

function normalizeWithMap(t: string): {norm: string; map: number[]} {
  let norm = '';
  const map: number[] = [];
  for (let i = 0; i < t.length;) {
    const cp = t.codePointAt(i) ?? 0;
    const chLen = cp > 0xffff ? 2 : 1;
    const folded = t.slice(i, i + chLen).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, ' ');
    for (let j = 0; j < folded.length; j++) {
      norm += folded[j];
      map.push(i);
    }
    i += chLen;
  }
  map.push(t.length);
  return {norm, map};
}

export function findMentionTrigger(
  text: string,
  cursor: number,
  candidates: MentionCandidate[] = [],
): MentionTrigger | null {
  const safeCursor = Math.max(0, Math.min(cursor, text.length));
  const before = text.slice(0, safeCursor);
  const atIdx = before.lastIndexOf('@');
  if (atIdx < 0) return null;
  if (atIdx > 0 && !/\s/.test(before[atIdx - 1])) return null;
  const query = before.slice(atIdx + 1);
  if (/[\r\n]/.test(query)) return null;
  if (/\s/.test(query)) {
    const qNorm = normalizeMentionText(query);
    const hasPrefixMatch = candidates.some((c) => {
      const names = [c.insert, c.label, ...(c.aliases ?? [])];
      return names.some((n) => normalizeMentionText(n).startsWith(qNorm));
    });
    if (!hasPrefixMatch) return null;
  }
  return {start: atIdx, end: safeCursor, query};
}

export function filterMentionCandidates(candidates: MentionCandidate[], query: string): MentionCandidate[] {
  const q = normalizeMentionText(query.trim());
  if (!q) return candidates;
  const scored = candidates
    .map((c) => {
      const fields = [c.insert, c.label, ...(c.aliases ?? [])].map(normalizeMentionText);
      const exactPrefix = fields.some((f) => f.startsWith(q));
      const wordMatch = fields.some((f) => f.includes(q));
      const subMatch = normalizeMentionText(c.sub).includes(q);
      const score = exactPrefix ? 0 : wordMatch ? 1 : subMatch ? 2 : -1;
      return {c, score};
    })
    .filter((x) => x.score >= 0)
    .sort((a, b) => a.score - b.score);
  return scored.map((x) => x.c);
}

export function applyMentionInsertion(
  text: string,
  trigger: {start: number; end: number},
  insertName: string,
): {text: string; cursor: number} {
  const prefix = text.slice(0, trigger.start);
  const suffix = text.slice(trigger.end);
  const needsSpace = suffix.length === 0 || !/^\s/.test(suffix);
  const inserted = `@${insertName}${needsSpace ? ' ' : ''}`;
  const nextText = prefix + inserted + suffix;
  const cursor = prefix.length + inserted.length;
  return {text: nextText, cursor};
}

export interface MentionMatchSpan<T> {
  at: number;
  end: number;
  kind: 'everyone' | 'father' | 'agent';
  agent?: T;
}

export interface MentionRoutingResult<T> {
  mentionsEveryone: boolean;
  mentionsFather: boolean;
  fatherFirst: boolean;
  mentionedAgents: T[];
  cleanedMessage: string;
}

/**
 * Extracts explicit @mentions (@everyone, @all, @AgentName, @Agent Father) in text order
 * and strips them cleanly so models receive only the user's actual request.
 */
export function parseMentionRouting<T extends {name: string}>(
  text: string,
  agents: T[],
  fatherName = 'Agent Father',
): MentionRoutingResult<T> {
  const spans: MentionMatchSpan<T>[] = [];
  const {norm: lower, map} = normalizeWithMap(text);

  const isBoundaryAfter = (idx: number): boolean => idx >= lower.length || /[\s,.:;!?()[\]{}"'،؛/]/.test(lower[idx]);
  const isBoundaryBefore = (idx: number): boolean => idx === 0 || /[\s"'([{،]/.test(lower[idx - 1]);

  const tryMatchAt = (pos: number, token: string): number => {
    const tNorm = normalizeMentionText(token);
    if (!tNorm) return -1;
    if (!lower.startsWith(tNorm, pos)) return -1;
    const end = pos + tNorm.length;
    return isBoundaryAfter(end) ? end : -1;
  };

  const sortedAgents = [...agents].sort((a, b) => b.name.length - a.name.length);
  const everyoneAliases = ['everyone', 'everybody', 'all', 'tous', 'tout le monde'];
  const fatherAliases = [fatherName, 'agentfather', 'father'];

  let i = 0;
  while (i < lower.length) {
    if (lower[i] === '@' && isBoundaryBefore(i)) {
      let matched: MentionMatchSpan<T> | null = null;

      for (const alias of everyoneAliases) {
        const end = tryMatchAt(i + 1, alias);
        if (end > i) {
          matched = {at: i, end, kind: 'everyone'};
          break;
        }
      }

      if (!matched) {
        for (const fa of fatherAliases) {
          const end = tryMatchAt(i + 1, fa);
          if (end > i) {
            matched = {at: i, end, kind: 'father'};
            break;
          }
        }
      }

      if (!matched) {
        for (const ag of sortedAgents) {
          const end = tryMatchAt(i + 1, ag.name);
          if (end > i) {
            matched = {at: i, end, kind: 'agent', agent: ag};
            break;
          }
        }
      }

      if (matched) {
        spans.push(matched);
        i = matched.end;
        continue;
      }
    }
    i++;
  }

  const mentionsEveryone = spans.some((s) => s.kind === 'everyone');
  const firstFather = spans.find((s) => s.kind === 'father');
  const firstAgent = spans.find((s) => s.kind === 'agent' || s.kind === 'everyone');
  const mentionsFather = Boolean(firstFather);
  const fatherFirst = Boolean(firstFather && (!firstAgent || firstFather.at < firstAgent.at));

  const seen = new Set<T>();
  const mentionedAgents: T[] = [];
  for (const s of spans) {
    if (s.kind === 'agent' && s.agent && !seen.has(s.agent)) {
      seen.add(s.agent);
      mentionedAgents.push(s.agent);
    }
  }

  let cleaned = text;
  if (spans.length) {
    // Compute original-string ranges, absorbing connectors (and/et/&/,/و) between consecutive @mentions.
    const ranges = spans.map((sp) => ({
      start: map[sp.at] ?? sp.at,
      end: map[sp.end] ?? sp.end,
    }));
    let buf = text;
    for (let k = ranges.length - 1; k >= 0; k--) {
      let cutEnd = ranges[k].end;
      if (k + 1 < ranges.length) {
        const between = text.slice(ranges[k].end, ranges[k + 1].start);
        if (/^\s*(?:,|and|et|&|و)?\s*$/i.test(between)) {
          cutEnd = ranges[k + 1].start;
        }
      }
      buf = buf.slice(0, ranges[k].start) + buf.slice(cutEnd);
    }
    cleaned = buf
      .replace(/^\s*(?:[,:;،؛]+\s*)+/, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  return {mentionsEveryone, mentionsFather, fatherFirst, mentionedAgents, cleanedMessage: cleaned};
}
