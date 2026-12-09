import { isValidDate, type HasValue, type SearchMessagesResponse } from '@weave/shared';
import { Button, Checkbox, Popover } from '@weave/ui';
import { AlertTriangle, ChevronDown, X } from 'lucide-react';
import { useId, useMemo, useRef, useState } from 'react';
import { t } from '../../i18n';
import { displayName } from '../../lib/names';
import { applyFilter, filtersOf, type FilterPatch } from '../../lib/searchFilters';
import { useWorkspaces } from '../../stores/workspace';

/**
 * SRCH-02 필터 UI(사람·대화방·기간·유형). 상태는 검색어 문자열 하나다:
 * 필터를 바꾸면 수식어를 다시 쓰고(applyFilter), 검색창에서 수식어를 고치면 필터가 그 값을 읽는다(filtersOf)
 */
export function SearchFilters({
  wid,
  query,
  resolved,
  onChange,
}: {
  wid: string;
  query: string;
  /** 서버가 해석한 사람·대화방 (검색 응답). 아직 없으면 null */
  resolved?: SearchMessagesResponse['resolved'] | null;
  onChange: (q: string) => void;
}) {
  const f = filtersOf(query);
  const ws = useWorkspaces((s) => s.byWs[wid])!;
  const apply = (patch: FilterPatch) => onChange(applyFilter(query, patch));
  const toggle = <T,>(list: T[], v: T) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

  const people = useMemo(
    () =>
      Object.values(ws.users).map((u) => ({
        value: u.name,
        label: displayName(u),
        hint: u.title ?? null,
      })),
    [ws.users],
  );
  const channels = useMemo(
    () =>
      Object.values(ws.channels)
        .filter((c) => c.type === 'public' || c.type === 'private')
        .map((c) => ({ value: c.name ?? '', label: `#${c.name ?? ''}`, hint: null })),
    [ws.channels],
  );

  // 해석 결과: 찾았으면 지금 표시 이름, 못 찾았으면 입력 글자 + 경고 (null = 아직 모름)
  const find = (list: Array<{ token: string; ids: string[] }> | undefined, v: string) => {
    const norm = (x: string) => x.replace(/^[@#]/, '').toLowerCase();
    return list?.find((r) => norm(r.token) === norm(v)) ?? null;
  };
  const personName = (v: string, list: Array<{ token: string; ids: string[] }> | undefined) => {
    const r = find(list, v);
    if (!r) return { name: v, missing: false };
    if (!r.ids.length) return { name: v, missing: !!resolved };
    return { name: r.ids.map((id) => displayName(ws.users[id])).join(', '), missing: false };
  };
  const channelName = (v: string) => {
    const r = find(resolved?.inChannels, v);
    if (!r) return { name: `#${v}`, missing: false };
    if (!r.ids.length) return { name: `#${v}`, missing: true };
    return { name: r.ids.map((id) => `#${ws.channels[id]?.name ?? v}`).join(', '), missing: false };
  };
  const chips: Array<{ key: string; label: string; missing: boolean; remove: () => void }> = [
    ...f.from.map((v) => {
      const p = personName(v, resolved?.from);
      return {
        key: `from:${v}`,
        label: t('search.filter.fromChip', { name: p.name }),
        missing: p.missing,
        remove: () => apply({ from: f.from.filter((x) => x !== v) }),
      };
    }),
    ...f.inChannels.map((v) => {
      const c = channelName(v);
      return {
        key: `in:#${v}`,
        label: t('search.filter.inChip', { name: c.name }),
        missing: c.missing,
        remove: () => apply({ inChannels: f.inChannels.filter((x) => x !== v) }),
      };
    }),
    ...f.inUsers.map((v) => {
      const p = personName(v, resolved?.inUsers);
      return {
        key: `in:@${v}`,
        label: t('search.filter.dmChip', { name: p.name }),
        missing: p.missing,
        remove: () => apply({ inUsers: f.inUsers.filter((x) => x !== v) }),
      };
    }),
  ];
  // 칩을 지우면 다음 칩(없으면 앞 칩, 없으면 필터 묶음 첫 버튼)으로 포커스를 옮긴다
  const group = useRef<HTMLDivElement>(null);
  const chipList = useRef<HTMLUListElement>(null);
  const removeChip = (i: number) => {
    chips[i]!.remove();
    requestAnimationFrame(() => {
      const buttons = chipList.current?.querySelectorAll<HTMLButtonElement>('button');
      const next = buttons?.[Math.min(i, buttons.length - 1)];
      (next ?? group.current?.querySelector<HTMLButtonElement>('button'))?.focus();
    });
  };
  const anyFilter =
    chips.length > 0 || f.before || f.after || f.on || f.has.length > 0 || f.isThread;

  return (
    <div ref={group} role="group" aria-label={t('search.filters')} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <PickFilter
          label={t('search.filter.from')}
          options={people}
          selected={f.from}
          onToggle={(v) => apply({ from: toggle(f.from, v) })}
        />
        <PickFilter
          label={t('search.filter.in')}
          options={channels}
          selected={f.inChannels}
          onToggle={(v) => apply({ inChannels: toggle(f.inChannels, v) })}
          extra={{
            label: t('search.filter.inDm'),
            options: people,
            selected: f.inUsers,
            onToggle: (v) => apply({ inUsers: toggle(f.inUsers, v) }),
          }}
        />
        <DateFilter after={f.after} before={f.before} on={f.on} onChange={(p) => apply(p)} />
        <Popover
          label={t('search.filter.type')}
          trigger={
            <Button size="sm" variant="secondary">
              {t('search.filter.type')}
              {(f.has.length > 0 || f.isThread) && ` (${f.has.length + (f.isThread ? 1 : 0)})`}
              <ChevronDown size={14} aria-hidden />
            </Button>
          }
        >
          <fieldset className="flex flex-col gap-2 p-3">
            <legend className="sr-only">{t('search.filter.type')}</legend>
            {(['file', 'link'] as HasValue[]).map((h) => (
              <Checkbox
                key={h}
                label={t(`search.filter.has.${h}`)}
                checked={f.has.includes(h)}
                onChange={() => apply({ has: toggle(f.has, h) })}
              />
            ))}
            <Checkbox
              label={t('search.filter.isThread')}
              checked={f.isThread}
              onChange={() => apply({ isThread: !f.isThread })}
            />
          </fieldset>
        </Popover>
        {anyFilter && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              apply({
                from: [],
                inChannels: [],
                inUsers: [],
                before: null,
                after: null,
                on: null,
                has: [],
                isThread: false,
              })
            }
          >
            {t('search.clearFilters')}
          </Button>
        )}
      </div>
      {chips.length > 0 && (
        <ul ref={chipList} className="flex flex-wrap gap-1" aria-label={t('search.activeFilters')}>
          {chips.map((c, i) => (
            <li key={c.key}>
              <button
                type="button"
                onClick={() => removeChip(i)}
                aria-label={t('search.filter.remove', {
                  label: c.missing ? `${c.label} (${t('search.filter.notFound')})` : c.label,
                })}
                className={
                  c.missing
                    ? 'inline-flex h-6 items-center gap-1 rounded-md border border-fg-danger bg-highlight px-2 text-xs font-semibold text-fg-danger focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus'
                    : 'inline-flex h-6 items-center gap-1 rounded-md border border-line-selected bg-mention px-2 text-xs font-semibold text-fg-link focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus'
                }
              >
                {c.missing && <AlertTriangle size={12} aria-hidden />}
                {c.label}
                <X size={12} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Opt = { value: string; label: string; hint: string | null };
type PickGroup = {
  label: string;
  options: Opt[];
  selected: string[];
  onToggle: (v: string) => void;
};

function PickFilter({ extra, ...main }: PickGroup & { extra?: PickGroup }) {
  const [term, setTerm] = useState('');
  const count = main.selected.length + (extra?.selected.length ?? 0);
  const groups = extra ? [main, extra] : [main];
  const match = (o: Opt) => {
    const s = term.trim().toLowerCase();
    return !s || o.label.toLowerCase().includes(s) || o.value.toLowerCase().includes(s);
  };
  return (
    <Popover
      label={main.label}
      onOpenChange={(o) => !o && setTerm('')}
      trigger={
        <Button size="sm" variant="secondary">
          {main.label}
          {count > 0 && ` (${count})`}
          <ChevronDown size={14} aria-hidden />
        </Button>
      }
    >
      <div className="w-64 p-2">
        <input
          type="search"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          aria-label={t('search.filter.find', { label: main.label })}
          placeholder={t('search.filter.find', { label: main.label })}
          className="mb-2 h-8 w-full rounded-md border border-line-strong bg-canvas px-2 text-sm text-fg placeholder:text-fg-subtle focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
        />
        <div className="max-h-64 overflow-y-auto">
          {groups.map((g) => {
            const list = g.options.filter(match).slice(0, 30);
            return (
              <fieldset key={g.label} className="mb-2">
                <legend className="px-1 py-1 text-xs font-semibold text-fg-muted">{g.label}</legend>
                {list.length === 0 && (
                  <p className="px-1 text-xs text-fg-subtle">{t('suggest.empty')}</p>
                )}
                {list.map((o) => (
                  <Checkbox
                    key={o.value}
                    className="flex w-full rounded-md px-1 py-1 hover:bg-muted"
                    label={
                      <span className="min-w-0 truncate">
                        {o.label}
                        {o.hint && <span className="ml-1 text-xs text-fg-subtle">{o.hint}</span>}
                      </span>
                    }
                    checked={g.selected.includes(o.value)}
                    onChange={() => g.onToggle(o.value)}
                  />
                ))}
              </fieldset>
            );
          })}
        </div>
      </div>
    </Popover>
  );
}

function DateFilter({
  after,
  before,
  on,
  onChange,
}: {
  after: string | null;
  before: string | null;
  on: string | null;
  onChange: (p: FilterPatch) => void;
}) {
  const active = !!(after || before || on);
  const hintId = useId();
  const [mode, setMode] = useState<'on' | 'range'>(on ? 'on' : 'range');
  const date = (v: string) => (v && isValidDate(v) ? v : null);
  const input =
    'h-8 rounded-md border border-line-strong bg-canvas px-2 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus';
  const pick = (m: 'on' | 'range') => {
    setMode(m);
    // 방식을 바꾸면 다른 방식의 값은 지운다 (on과 before/after는 함께 쓰지 않는다)
    if (m === 'on' && (after || before)) onChange({ after: null, before: null });
    if (m === 'range' && on) onChange({ on: null });
  };
  return (
    <Popover
      label={t('search.filter.date')}
      trigger={
        <Button size="sm" variant="secondary">
          {t('search.filter.date')}
          {active && ' (1)'}
          <ChevronDown size={14} aria-hidden />
        </Button>
      }
    >
      <div className="flex w-64 flex-col gap-3 p-3 text-sm text-fg">
        <fieldset className="flex gap-4">
          <legend className="sr-only">{t('search.filter.dateMode')}</legend>
          {(['on', 'range'] as const).map((m) => (
            <label key={m} className="flex items-center gap-1.5">
              <input
                type="radio"
                name="search-date-mode"
                checked={mode === m}
                onChange={() => pick(m)}
                className="size-4 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              />
              {t(`search.filter.mode.${m}`)}
            </label>
          ))}
        </fieldset>
        {mode === 'on' ? (
          <label className="flex flex-col gap-1">
            <span className="font-semibold">{t('search.filter.on')}</span>
            <input
              type="date"
              value={on ?? ''}
              onChange={(e) => onChange({ on: date(e.target.value), after: null, before: null })}
              className={input}
            />
          </label>
        ) : (
          <>
            <label className="flex flex-col gap-1">
              <span className="font-semibold">{t('search.filter.after')}</span>
              <span id={`${hintId}-after`} className="text-xs text-fg-muted">
                {t('search.filter.afterHint')}
              </span>
              <input
                type="date"
                aria-describedby={`${hintId}-after`}
                value={after ?? ''}
                onChange={(e) => onChange({ after: date(e.target.value), on: null })}
                className={input}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-semibold">{t('search.filter.before')}</span>
              <span id={`${hintId}-before`} className="text-xs text-fg-muted">
                {t('search.filter.beforeHint')}
              </span>
              <input
                type="date"
                aria-describedby={`${hintId}-before`}
                value={before ?? ''}
                onChange={(e) => onChange({ before: date(e.target.value), on: null })}
                className={input}
              />
            </label>
          </>
        )}
      </div>
    </Popover>
  );
}
