import { formatPrice } from '../utils/format';

/** The fluorescent card with marker writing that every stall uses. */
export const PriceTag = ({ price, estimated, large }: { price: number; estimated?: boolean; large?: boolean }) => (
  <span className={`price-tag${large ? ' price-large' : ''}`}>
    {estimated && <small>כ-</small>}
    {formatPrice(price)}
  </span>
);
