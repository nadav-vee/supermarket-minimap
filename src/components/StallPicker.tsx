import type { Market, Offer, Point, Product, Stall } from '../types/market';
import { formatMeters, formatPrice, unitPriceLabel } from '../utils/format';
import { pathLength } from '../utils/geometry';
import { describeStall } from '../utils/guidance';
import { findPath, stallNode } from '../utils/routing';
import { StallFront } from './StallFront';
import { Sheet } from './Sheet';

interface Props {
  market: Market;
  title: string;
  product: Product;
  offers: readonly { stall: Stall; offer: Offer }[];
  current?: string;
  /** Shows the walk from here. */
  from?: Point;
  onPick: (stallId: string) => void;
  onClose: () => void;
  children?: React.ReactNode;
}

export function StallPicker({ market, title, product, offers, current, from, onPick, onClose, children }: Props) {
  return (
    <Sheet title={title} onClose={onClose}>
      {offers.length === 0 && <p className="muted">אף דוכן אחר במפה לא מוכר {product.name}.</p>}
      <ul className="stall-options">
        {offers.map(({ stall, offer }) => {
          const walk = from && findPath(market, from, stallNode(stall.id));
          return (
            <li key={stall.id}>
              <button aria-current={stall.id === current} onClick={() => onPick(stall.id)}>
                <StallFront stall={stall} />
                <span>
                  <b>{stall.name}</b>
                  <small>{describeStall(market, stall)}{walk && ` · ${formatMeters(pathLength(walk))} מכאן`}</small>
                </span>
                <span className="unit-price">{formatPrice(offer.price)}<small>{unitPriceLabel(product)}</small></span>
              </button>
            </li>
          );
        })}
      </ul>
      {children}
    </Sheet>
  );
}
