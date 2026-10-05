/**
 * Снятые ордера, общие для дашборда и терминала.
 * Биржа и кэш снимков могут ещё пару секунд отдавать отменённый ордер — по этому списку он не воскресает.
 */
const ПОМНИМ_МС = 120_000;
const снятые = new Map<string, number>();
const слушатели = new Set<(ids: string[]) => void>();

function почистить() {
  const порог = Date.now() - ПОМНИМ_МС;
  for (const [id, время] of снятые) if (время < порог) снятые.delete(id);
}

export function отметитьСнятыми(ids: string[]) {
  const список = ids.filter(Boolean);
  if (!список.length) return;
  почистить();
  const сейчас = Date.now();
  for (const id of список) снятые.set(id, сейчас);
  for (const слушатель of слушатели) слушатель(список);
}

export function ордерСнят(id: string): boolean {
  const время = снятые.get(id);
  return время != null && Date.now() - время < ПОМНИМ_МС;
}

export function безСнятых<T extends { id: string }>(ордера: T[]): T[] {
  return снятые.size ? ордера.filter((о) => !ордерСнят(о.id)) : ордера;
}

export function наСнятие(слушатель: (ids: string[]) => void): () => void {
  слушатели.add(слушатель);
  return () => слушатели.delete(слушатель);
}
