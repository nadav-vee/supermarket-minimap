import type { Market, Stall } from '../types/market';
import { neighborsOf, type Neighbor } from '../utils/stallSpace';
import { formatMeters } from '../utils/format';
import { categoryEmoji } from './theme';

/** What a stall looks like from the street: its photo, or a drawing in its own colours. */
export function StallFront({ stall }: { stall: Stall }) {
  const { look } = stall;
  if (look.photo) return <img className="front" src={look.photo} alt={`החזית של ${stall.name}`} />;
  const goods = look.goodsColors.length > 0 ? look.goodsColors : ['#c9a35a'];
  const isStall = stall.kind === 'stall';
  return (
    <svg className="front" viewBox="0 0 120 84" preserveAspectRatio="xMidYMid slice" role="img" aria-label={`ציור החזית של ${stall.name}`}>
      <rect width="120" height="84" fill="#c9b99a" />
      <path d="M0 9h120M30 0v9M78 0v9" stroke="#b3a283" />
      <rect x="6" y="30" width="108" height="54" fill="#3b332c" />
      {!isStall && [38, 48].map((y, row) => (
        <g key={y}>
          {Array.from({ length: 12 }, (_, i) => (
            <rect key={i} x={10 + i * 8.5} y={y - (i % 3)} width="7" height={7 + (i % 3)} fill={goods[(i + row) % goods.length]} opacity=".85" />
          ))}
          <path d={`M8 ${y + 7.5}h104`} stroke="#8a7a66" />
        </g>
      ))}
      <rect x="6" y="66" width={isStall ? 108 : 40} height="18" fill="#8f6a42" />
      {!isStall && <rect x="74" y="66" width="40" height="18" fill="#8f6a42" />}
      {Array.from({ length: 22 }, (_, i) => {
        const x = 9 + (i % 11) * 10.2;
        if (!isStall && x > 44 && x < 76) return null;
        return <circle key={i} cx={x} cy={i < 11 ? 60 : 66} r="5.2" fill={goods[(i * 2 + (i > 10 ? 1 : 0)) % goods.length]} />;
      })}
      <rect x="4" y="11" width="112" height="19" rx="1.5" fill={look.signColor} />
      <text x="60" y="21.5" textAnchor="middle" dominantBaseline="central" fill={look.signTextColor} fontFamily="Karantina, sans-serif" fontWeight="700" fontSize="17" {...(stall.name.length > 14 && { textLength: 106, lengthAdjust: 'spacingAndGlyphs' as const })}>
        {stall.name}
      </text>
      {isStall && Array.from({ length: 9 }, (_, i) => (
        <path key={i} d={`M${4 + i * 12.44} 30h12.44v8a6.22 5 0 0 1-12.44 0Z`} fill={look.signColor} opacity={i % 2 ? 0.55 : 1} stroke="#0002" />
      ))}
    </svg>
  );
}

/** The target between its neighbours, in the order seen when facing it. */
export function StreetStrip({ market, stall }: { market: Market; stall: Stall }) {
  const around = neighborsOf(market, stall);
  const find = (side: Neighbor['side']) => around.find((n) => n.side === side);
  const [right, left, opposite] = [find('right'), find('left'), find('opposite')];
  const side = (neighbor: Neighbor | undefined, label: string) => (
    <figure className="strip-side">
      {neighbor ? <StallFront stall={neighbor.stall} /> : <div className="front front-none" />}
      <figcaption>
        <small>{label}</small>
        {neighbor?.stall.name ?? 'לא ממופה'}
        {neighbor && neighbor.meters > 2 && <small> ({formatMeters(neighbor.meters)})</small>}
      </figcaption>
    </figure>
  );
  return (
    <div className="strip">
      <div className="strip-row">
        {side(right, 'מימין')}
        <figure className="strip-target">
          <StallFront stall={stall} />
          <figcaption>{categoryEmoji(stall.category)} {stall.name}</figcaption>
        </figure>
        {side(left, 'משמאל')}
      </div>
      {stall.look.text && <p>{stall.look.text}</p>}
      <p className="strip-notes">
        {opposite && <span>ממול: {opposite.stall.name}</span>}
        {stall.position === 'estimate' && <span>המיקום לאורך הרחוב משוער</span>}
      </p>
    </div>
  );
}
