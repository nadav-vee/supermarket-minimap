import { useEffect, useRef, useState } from 'react';
import { otherShelf, substituteFor, type QuestItem, type ShoppingQuest } from '../hooks/useShoppingQuest';
import { formatPrice } from '../utils/format';
import { sideForApproach } from '../utils/geometry';
import type { SoundName } from '../utils/sfx';

interface ItemCardProps {
  quest: ShoppingQuest;
  item: QuestItem;
  play: (sound: SoundName) => void;
}

/** Shelf-tag card for the item in front of the player. Mount with a key per product. */
export function ItemCard({ quest, item, play }: ItemCardProps) {
  const { store, dispatch } = quest;
  const { product, location } = item;
  const [isMissing, setIsMissing] = useState(false);
  const primary = useRef<HTMLButtonElement>(null);
  const node = quest.nodes.get(location.nodeId)!;
  const shelf = otherShelf(item);
  const substitute = substituteFor(quest, item);
  const substituteNode = substitute && quest.nodes.get(substitute.nodeId);

  useEffect(() => {
    primary.current?.focus({ preventScroll: true });
  }, [isMissing]);

  return (
    <section className="sq-card" aria-label={`You found ${product.name}`}>
      <div className="sq-card-main">
        <img src={product.imageUrl} alt="" width={64} height={64} />
        <div className="sq-card-text">
          <h2>{product.name}</h2>
          <p>
            {node.aisle ?? product.category}, {sideForApproach(location, node, quest.player.heading)} side
          </p>
        </div>
        <p className="sq-card-price">{formatPrice(store, product.price)}</p>
      </div>
      {isMissing ? (
        <div className="sq-card-options">
          {shelf && (
            <button
              ref={primary}
              className="sq-button"
              onClick={() => {
                play('skip');
                dispatch({ type: 'tryOtherShelf', productId: product.id });
              }}
            >
              Try the other shelf, {quest.nodes.get(shelf.nodeId)?.aisle}
            </button>
          )}
          {substitute && (
            <button
              ref={shelf ? undefined : primary}
              className="sq-button"
              onClick={() => {
                play('skip');
                dispatch({ type: 'skip', productId: product.id, substituteId: substitute.id });
              }}
            >
              Swap for {substitute.name}
              {substituteNode?.aisle && `, ${substituteNode.aisle}`}
            </button>
          )}
          <button
            ref={shelf || substitute ? undefined : primary}
            className="sq-button"
            onClick={() => {
              play('skip');
              dispatch({ type: 'skip', productId: product.id });
            }}
          >
            {`Skip ${product.name}`}
          </button>
          <button className="sq-button sq-button-quiet" onClick={() => setIsMissing(false)}>
            Back
          </button>
        </div>
      ) : (
        <div className="sq-card-actions">
          <button
            ref={primary}
            className="sq-button sq-button-primary"
            onClick={() => {
              play('collect');
              dispatch({ type: 'collect', productId: product.id });
            }}
          >
            Collect item
          </button>
          <button className="sq-button" onClick={() => setIsMissing(true)}>
            Skip / unavailable
          </button>
        </div>
      )}
    </section>
  );
}
