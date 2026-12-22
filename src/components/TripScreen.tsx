import { useEffect, useMemo, useRef, useState } from 'react';
import type { Market, Stall } from '../types/market';
import { useShopper } from '../hooks/useShopper';
import { useTrip, type TripItem } from '../hooks/useTrip';
import { formatAmount, formatClock, formatMeters, formatPrice, unitPriceLabel } from '../utils/format';
import { distance, headingBetween, pathLength, pointAlong } from '../utils/geometry';
import { describePlacement, describeStall, guide } from '../utils/guidance';
import { estimateSeconds } from '../utils/planShopping';
import { findPath, routeThrough, stallNode } from '../utils/routing';
import { playSound } from '../utils/sfx';
import { ArView } from './ArView';
import type { ConfirmedTrip } from './ConfirmScreen';
import { isInside } from './drawScene';
import { ArrowIcon, CameraIcon, CartIcon, CheckIcon, ClockIcon, CloseIcon, EyeIcon, MapIcon, PauseIcon, UndoIcon, WalkIcon, ZoomOutIcon } from './icons';
import { MarketMap } from './MarketMap';
import { Sheet } from './Sheet';
import { StallFront, StreetStrip } from './StallFront';
import { StallPicker } from './StallPicker';

export interface TripResult {
  items: TripItem[];
  spent: number;
  minutes: number;
}

interface Props {
  market: Market;
  trip: ConfirmedTrip;
  onFinish: (result: TripResult) => void;
  onExit: () => void;
}

type View = 'map' | 'ar';
const HUD_INSET = { top: 66, bottom: 160 };
const HUD_INSET_WITH_LOOK = { top: 206, bottom: 160 };

export function TripScreen({ market, trip: confirmed, onFinish, onExit }: Props) {
  const trip = useTrip(market, confirmed.plan, confirmed.items);
  const { target } = trip;
  const [view, setView] = useState<View>('map');
  const [showAll, setShowAll] = useState(false);
  const [sheet, setSheet] = useState<'missing' | 'list' | 'exit' | Stall | null>(null);
  const [showStrip, setShowStrip] = useState(true);
  const [useDeviceCamera, setUseDeviceCamera] = useState(false);
  const [cameraProblem, setCameraProblem] = useState<string | null>(null);
  const [startedAt] = useState(() => Date.now());

  const start = useMemo(() => {
    const entrance = market.entrances.find((e) => e.id === confirmed.entranceId)!;
    const point = { x: entrance.x, y: entrance.y };
    const ahead = pointAlong(confirmed.plan.path, 4);
    return { point, heading: ahead ? headingBetween(point, ahead.point) : 0 };
  }, [market, confirmed]);

  // The shop just left stays open, or the shopper would jump out through its wall.
  const lastStall = useRef<string | null>(null);
  const [previousStall, setPreviousStall] = useState<string | null>(null);
  useEffect(() => {
    const id = target?.stall.id ?? null;
    if (id === lastStall.current) return;
    setPreviousStall(lastStall.current);
    lastStall.current = id;
  }, [target]);
  const openStalls = useMemo(() => [target?.stall.id, previousStall].filter((id) => id != null), [target, previousStall]);
  const shopper = useShopper(market, start, target, openStalls);
  const { pose, path, tracking, isWalking } = shopper;

  const guidance = target && guide(market, path, pose.heading, target.spot);
  const remaining = useMemo(() => {
    const open = trip.order.filter((id) => trip.items.some((i) => i.stallId === id && i.status === 'pending'));
    const [first, ...rest] = open;
    const walk = first === undefined ? 0 : pathLength(routeThrough(market, stallNode(first), rest.map((id) => ({ id }))));
    return { open, walk };
  }, [market, trip.order, trip.items]);
  const done = useMemo(() => trip.order.filter((id) => !remaining.open.includes(id)), [trip.order, remaining]);
  const finishAt = new Date(Date.now() + estimateSeconds(pathLength(path) + remaining.walk, remaining.open.length, trip.pending) * 1000);

  const wasArrived = useRef(false);
  const arrived = guidance?.arrived ?? false;
  useEffect(() => {
    if (arrived && !wasArrived.current) playSound('arrive');
    wasArrived.current = arrived;
  }, [arrived]);

  const { items, spent } = trip;
  useEffect(() => {
    if (target) return;
    playSound('finish');
    const timer = setTimeout(() => onFinish({ items, spent, minutes: (Date.now() - startedAt) / 60_000 }), 500);
    return () => clearTimeout(timer);
  }, [target, items, spent, startedAt, onFinish]);

  if (!target || !guidance) return <main className="trip" aria-busy="true" />;

  const { stall, item, product, offer } = target;
  const inside = isInside(stall, pose.point);
  const inStreet = !inside && distance(pose.point, stall) > 4;
  const hasLook = inStreet && showStrip && !(view === 'map' && showAll);
  const inset = hasLook ? HUD_INSET_WITH_LOOK : HUD_INSET;
  const total = trip.items.length;
  const handled = trip.taken + trip.skipped;
  const take = () => {
    playSound('collect');
    trip.setStatus(item.id, 'taken');
  };
  const notice = cameraProblem ?? shopper.message;

  return (
    <main className="trip">
      {view === 'ar' ? (
        <ArView
          market={market} pose={pose} path={path} target={target} useDeviceCamera={useDeviceCamera} topInset={inset.top}
          onCameraProblem={(m) => { setUseDeviceCamera(false); setCameraProblem(m); }}
          onLook={tracking === 'demo' ? shopper.look : undefined}
        />
      ) : (
        <MarketMap
          className="stage" market={market} view={showAll ? 'overview' : 'follow'} pose={pose} path={path} route={remaining.open} done={done} inset={inset}
          onTapStall={setSheet} onTapGround={shopper.setHere}
          label={`מפת השוק. היעד הבא: ${stall.name}, ${guidance.text}`}
        />
      )}

      <div className="hud-top">
        <div className="pill"><ClockIcon /><span>סיום משוער {formatClock(finishAt)}</span></div>
        <button className="pill" onClick={() => setSheet('list')} aria-label={`נלקחו ${trip.taken} מתוך ${total}. פתיחת הרשימה`}>
          <span className="progress"><i style={{ width: `${(handled / total) * 100}%` }} /></span>
          <b dir="ltr">{trip.taken}/{total}</b>
          <CartIcon />
        </button>
      </div>

      {hasLook && (
        <section className="look" aria-label="איך נראה היעד ומה לידו">
          <button className="icon-button" onClick={() => setShowStrip(false)} aria-label="הסתרה"><CloseIcon size={18} /></button>
          <StreetStrip market={market} stall={stall} />
        </section>
      )}

      <div className="side-tools">
        <button className="round" onClick={() => setView(view === 'ar' ? 'map' : 'ar')}>
          {view === 'ar' ? <MapIcon /> : <CameraIcon />}<span>{view === 'ar' ? 'מפה' : 'AR'}</span>
        </button>
        {view === 'map' && <button className="round" aria-pressed={showAll} onClick={() => setShowAll(!showAll)}><ZoomOutIcon /><span>{showAll ? 'קרוב' : 'הכול'}</span></button>}
        {view === 'ar' && <button className="round" aria-pressed={useDeviceCamera} onClick={() => { setCameraProblem(null); setUseDeviceCamera(!useDeviceCamera); }}><CameraIcon /><span>{useDeviceCamera ? 'הדמיה' : 'מצלמה'}</span></button>}
        {inStreet && !showStrip && <button className="round" onClick={() => setShowStrip(true)}><EyeIcon /><span>איך נראה</span></button>}
        <button className="round" aria-pressed={tracking === 'live'} onClick={() => void shopper.setMode(tracking === 'live' ? 'demo' : 'live')}>
          <WalkIcon /><span>{tracking === 'live' ? 'חי' : 'הדגמה'}</span>
        </button>
      </div>

      {view === 'ar' && (
        <div className="radar" onClick={() => setView('map')}>
          <MarketMap market={market} view="follow" pose={pose} path={path} route={remaining.open} done={done} inset={{ top: 0, bottom: 0 }} label="מפה קטנה" />
        </div>
      )}

      <div className="hud-bottom">
        {notice && (
          <div className="notice" role="status">
            {notice}
            <button className="icon-button" aria-label="סגירה" onClick={() => { setCameraProblem(null); shopper.dismissMessage(); }}><CloseIcon size={18} /></button>
          </div>
        )}
        <div className={`guide${guidance.arrived ? ' guide-here' : ''}`} role="status">
          <span className="guide-arrow"><ArrowIcon direction={guidance.direction} /></span>
          <span>
            <b>{guidance.text}</b>
            {(guidance.arrived || inside) && <small>{describePlacement(offer.placement, product, item.amount)}</small>}
          </span>
          {tracking === 'demo' && !guidance.arrived && (
            <button className="walk" onClick={() => shopper.setIsWalking(!isWalking)} aria-label={isWalking ? 'עצירה' : 'הליכה בהדגמה'}>
              {isWalking ? <PauseIcon /> : <WalkIcon />}
            </button>
          )}
        </div>
        <div className="dock-bar">
          <button className="dock-product" onClick={() => setSheet(stall)}>
            <span className="emoji">{product.emoji}</span>
            <span><b>{product.name}</b><small>{formatAmount(item.amount, product)} · {stall.name}</small></span>
          </button>
          <div className="dock-middle">
            <button className="icon-button" onClick={trip.undo} disabled={!trip.canUndo} aria-label="ביטול הפעולה האחרונה"><UndoIcon size={28} /></button>
            <button className="text-button" onClick={() => setSheet('missing')}>אין?</button>
          </div>
          <button className="take" onClick={take}>לקחתי <CheckIcon /></button>
        </div>
      </div>

      {sheet === 'missing' && (
        <StallPicker
          market={market} title={`אין ${product.name} כאן?`} product={product} offers={trip.alternatives(item)} from={pose.point}
          onPick={(stallId) => { trip.moveTo(item.id, stallId, pose.point); setSheet(null); }}
          onClose={() => setSheet(null)}
        >
          <button className="secondary" onClick={() => { playSound('skip'); trip.setStatus(item.id, 'skipped'); setSheet(null); }}>לוותר על {product.name}</button>
        </StallPicker>
      )}
      {sheet === 'list' && (
        <Sheet title="הרשימה" onClose={() => setSheet(null)}>
          <ul className="checklist">
            {trip.order.flatMap((id) => trip.items.filter((i) => i.stallId === id)).map((i) => {
              const p = market.products.find((x) => x.id === i.productId)!;
              return (
                <li key={i.id} data-status={i.status}>
                  <span className="emoji">{p.emoji}</span>
                  <span><b>{p.name}</b><small>{formatAmount(i.amount, p)} · {market.stalls.find((s) => s.id === i.stallId)!.name}</small></span>
                  {i.status === 'pending' ? <small>{i.id === item.id ? 'עכשיו' : ''}</small> : (
                    <button className="text-button" onClick={() => trip.setStatus(i.id, 'pending')}>{i.status === 'taken' ? 'נלקח' : 'ויתרנו'} · החזרה</button>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="muted">עד עכשיו: {formatPrice(trip.spent)}</p>
          <button className="secondary" onClick={() => setSheet('exit')}>סיום הקנייה</button>
        </Sheet>
      )}
      {sheet === 'exit' && (
        <Sheet title="לסיים עכשיו?" onClose={() => setSheet(null)}>
          <p>נשארו {trip.pending} מוצרים שעוד לא נלקחו.</p>
          <div className="row">
            <button className="secondary" onClick={onExit}>סיום בלי סיכום</button>
            <button className="primary" onClick={() => onFinish({ items, spent, minutes: (Date.now() - startedAt) / 60_000 })}>סיום וסיכום</button>
          </div>
        </Sheet>
      )}
      {sheet !== null && typeof sheet === 'object' && (
        <Sheet title={sheet.name} onClose={() => setSheet(null)}>
          <StallFront stall={sheet} />
          <p>{describeStall(market, sheet)}{sheet.look.text && `. ${sheet.look.text}.`}</p>
          <p className="muted">
            {formatMeters(pathLength(findPath(market, pose.point, { x: sheet.x, y: sheet.y }) ?? []))} מכאן
            {sheet.position === 'estimate' && ' · המיקום לאורך הרחוב משוער'}
          </p>
          <ul className="checklist">
            {trip.items.filter((i) => i.stallId === sheet.id).map((i) => {
              const p = market.products.find((x) => x.id === i.productId)!;
              const o = trip.offerOf(i);
              return <li key={i.id} data-status={i.status}><span className="emoji">{p.emoji}</span><span><b>{p.name}</b><small>{formatAmount(i.amount, p)}</small></span><small>{o.estimated && 'כ-'}{formatPrice(o.price)} {unitPriceLabel(p)}</small></li>;
            })}
          </ul>
          {sheet.id !== stall.id && remaining.open.includes(sheet.id) && (
            <button className="primary" onClick={() => { trip.goFirst(sheet.id, pose.point); setSheet(null); }}>קודם לכאן</button>
          )}
        </Sheet>
      )}
    </main>
  );
}
