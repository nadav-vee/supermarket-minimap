import type { QuestItem, ShoppingQuest } from '../hooks/useShoppingQuest';

/** The list during a quest, in the order it will be collected. Finished items move to the bottom. */
export function QuestChecklist({ quest }: { quest: ShoppingQuest }) {
  const { plan, items, targetItem, dispatch } = quest;
  const byId = new Map(items.map((i) => [i.product.id, i]));
  const ordered = plan.stops.flatMap((s) => s.productIds).map((id) => byId.get(id)!);
  const unreachable = plan.unroutableProductIds.map((id) => byId.get(id)!);
  const done = items.filter((i) => i.status !== 'pending');

  const place = (item: QuestItem) => quest.nodes.get(item.location.nodeId)?.aisle ?? item.product.category;
  const outcome = (item: QuestItem) => {
    if (item.status === 'collected') return 'Collected';
    const replacement = item.replacedBy && byId.get(item.replacedBy);
    return replacement ? `Swapped for ${replacement.product.name}` : 'Skipped';
  };

  return (
    <ul className="sq-checklist">
      {[...ordered, ...unreachable].map((item) => (
        <li key={item.product.id} aria-current={item === targetItem ? 'step' : undefined}>
          <img src={item.product.imageUrl} alt="" width={28} height={28} />
          <span>{item.product.name}</span>
          <span className="sq-checklist-note">{unreachable.includes(item) ? 'No path to shelf' : place(item)}</span>
        </li>
      ))}
      {done.map((item) => (
        <li key={item.product.id} className="sq-checklist-done">
          <img src={item.product.imageUrl} alt="" width={28} height={28} />
          <span>{item.product.name}</span>
          <span className="sq-checklist-note">{outcome(item)}</span>
          {!item.replacedBy && !quest.finished && (
            <button
              className="sq-link"
              aria-label={`Put ${item.product.name} back on the list`}
              onClick={() => dispatch({ type: 'restore', productId: item.product.id })}
            >
              Undo
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
