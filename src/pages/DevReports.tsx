// Developer-only preview of the redesigned report screens with SAMPLE data (not real Taft numbers).
// Reached at /dev/reports on the local dev server only; App.tsx removes it from production builds.
import { useState } from 'react'
import { ExpensesMonth } from './Expenses'
import { AvgCostView, RefillsView, SalesView, UsageView, VarianceView, WasteView } from './ReportViews'

const D = (i: number) => `2026-12-${String(7 + i).padStart(2, '0')}`
const P = (i: number) => `2026-11-${String(30 + i).padStart(2, '0')}`.replace('2026-11-31', '2026-12-01').replace('2026-11-32', '2026-12-02').replace('2026-11-33', '2026-12-03').replace('2026-11-34', '2026-12-04').replace('2026-11-35', '2026-12-05').replace('2026-11-36', '2026-12-06')
const sales = { days: [0, 2, 3, 5].map((i, k) => ({ business_date: D(i), sessions: [3, 4, 2, 10][k], pax: [15, 8, 5, 16][k], gross: [9965, 5452, 2, 11108][k], discounts: [347.68, 0, 0, 185.42][k], net: [9617.32, 5452, 2, 10922.58][k], vat: [980.75, 584.14, 0.22, 1120.64][k] })),
  pax_by_type: { 'Regular': 34, "Kids (kid's rate)": 6, 'Senior / PWD': 4 }, payments: { card: 13420, cash: 9180, gcash: 3393.9 },
  items: [['Unli Classic (per pax)', 22, 10978], ['Soju', 18, 2250], ['Unli Premium (per pax)', 16, 8262], ['Iced tea pitcher', 14, 1120], ['Cheese add-on', 11, 550], ['Samgyupsal take-out set', 6, 2833]].map(([name, qty, net]) => ({ name, qty, net })),
  refills: { rounds: 9, plates: 17 }, voids: 0, by_channel: { take_out: { bills: 6, net: 3320 } } }
const prev = { days: [P(1), P(3), P(5)].map((d, k) => ({ business_date: d, sessions: 2, pax: 2, gross: [900, 1200, 695][k], discounts: 0, net: [900, 1200, 695][k], vat: 0 })) }
const salesX = { payment_counts: { card: 9, cash: 7, gcash: 3 }, discounts: [{ name: 'Senior / PWD (20%)', amount: 347.68 }, { name: 'Promo', amount: 185.42 }],
  heatmap: [1, 2, 3, 4, 5, 6, 7].flatMap((dow) => [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22].map((hour) => ({ dow, hour, guests: Math.max(0, Math.round((hour >= 17 && hour <= 20 ? 8 : hour <= 13 ? 4 : 1.5) * (dow >= 5 ? 1.6 : 1) - (hour === 15 ? 1 : 0))) }))) }
const cost = [['Pork Belly (frozen)', 'Manila Meat Hub', 132000, 329, 331, [[ '2026-11-10', 318], ['2026-12-07', 338]]], ['Pork Belly (frozen)', 'Taft Frozen Traders', 40000, 342, 342, [['2026-11-20', 342]]],
  ['Beef Shortplate (frozen)', 'Prime Cuts PH', 62000, 410, 409, [['2026-11-10', 410], ['2026-12-07', 412]]], ['Beef Shortplate (frozen)', 'Manila Meat Hub', 39000, 416, 414, [['2026-11-12', 414], ['2026-12-01', 418]]],
  ['Pork Shoulder (frozen)', 'Manila Meat Hub', 88000, 259, 261, [['2026-11-10', 255], ['2026-12-07', 270]]], ['Peeled Garlic', 'Divisoria', 9000, 160, 160, [['2026-11-10', 147], ['2026-12-07', 165]]],
  ['Rice', 'NFA', 300000, 24, 24, [['2026-11-10', 24], ['2026-12-07', 24]]]].map(([name, supplier, qty, sa, wa, tr]: any) => ({ name, supplier, count_unit: 'kg', count_unit_factor: 1000, qty, spent: (qty / 1000) * wa, deliveries: tr.length,
    simple_avg_per_count_unit: sa, weighted_avg_per_count_unit: wa, trend: tr.map(([date, price]: any) => ({ date, price })) }))
const costX = { deliveries: 31, items_on_list: 58, weekly: ['2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07'].flatMap((week, i) => [
  { name: 'Pork Belly (frozen)', week, price: 318 + i * 5 }, { name: 'Beef Shortplate (frozen)', week, price: 410 + (i % 2) * 4 }, { name: 'Pork Shoulder (frozen)', week, price: 255 + i * 3.5 }]) }
const weeks = ['2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07']
const usage = [['Pork Belly (frozen)', [42, 48, 45, 56], 185.3, -3.1], ['Beef Shortplate (frozen)', [30, 33, 31, 38], 130.4, -1.2], ['Pork Shoulder (frozen)', [18, 20, 22, 24], 77.1, -8.2],
  ['Lettuce (fresh)', [11, 12, 10, 14], 43.7, -7.1], ['Kimchi (bulk)', [8, 9, 9, 11], 39, 5.4], ['Rice', [70, 72, 69, 75], 288, 0.8]].flatMap(([name, kgs, pos, g]: any) =>
  weeks.map((week, i) => ({ week, name, base_unit: 'g', actual: kgs[i] * 1000, theoretical: (pos * 1000) / 4, gap: -((g / 100) * pos * 1000) / 4, gap_value: (-((g / 100) * pos * 1000) / 4) * 0.3 })))
const waste = { logged: [[3, 'Daepae', 'expired', 7930, 1850, 'Rico D.'], [5, 'Lettuce (fresh)', 'spoilage', 2100, 250, 'Mae G.'], [5, 'Pork Belly (frozen)', 'plate_waste', 600, 200, 'Joy V.'], [0, 'Kimchi', 'spoilage', 1500, 300, 'Rico D.'],
  [0, 'Rice', 'plate_waste', 3000, 310, 'Mae G.'], [2, 'Lettuce (fresh)', 'over_portioning', 900, 120, 'Joy V.'], [2, 'Kimchi', 'spoilage', 1200, 240, 'Rico D.'], [6, 'Samgyupsal', 'plate_waste', 800, 280, 'Mae G.']]
  .map(([i, name, reason, qty, value, by]: any) => ({ business_date: D(i), name, reason, qty, base_unit: 'g', value, by })), prep_trim: [{ trim: 4200 }, { trim: 3100 }, { trim: 2300 }] }
const wasteX = { net_sales: 260000, prep_runs: 14, yield: [{ name: 'Pork Belly (frozen)', input: 100, output: 92 }, { name: 'Beef Shortplate (frozen)', input: 100, output: 88 }, { name: 'Pork Shoulder (frozen)', input: 100, output: 85 }] }
const cd = ['2026-11-22', '2026-11-29', '2026-12-06', '2026-12-12']
const variance = { lines: [[3, 'Pork Shoulder (frozen)', 18400, 17000, -380, null, true], [3, 'Soju', 96, 94, -160, null, true], [2, 'Pork Shoulder (frozen)', 21000, 18900, -560, 'Trim not logged', true],
  [2, 'Kimchi (bulk)', 6000, 7500, 180, 'Delivery not entered', true], [1, 'Pork Belly (frozen)', 20000, 19200, -410, 'Over-portioning', true], [0, 'Pork Belly (frozen)', 21000, 20550, -450, 'Over-portioning', true],
  [1, 'Soju', 90, 89, -80, null, true], [0, 'Peeled Garlic', 2000, 1600, -410, null, false], [3, 'Rice', 30000, 30500, 120, null, false]]
  .map(([i, name, expected, counted, value, reason, flagged]: any) => ({ business_date: cd[i], name, base_unit: name === 'Soju' ? 'pc' : 'g', expected, counted, value, reason, flagged })),
  repeat_offenders: [{ name: 'Pork Shoulder (frozen)', times: 2, value: -940 }, { name: 'Pork Belly (frozen)', times: 2, value: -860 }, { name: 'Soju', times: 2, value: -240 }] }
const varianceX = { counted_lines: 136, used_value: 260000, counts: cd.map((date, i) => ({ id: String(i), date, type: 'closing', value: [-640, -410, -1050, -770][i] })) }
const refills = { by_cut: [['Samgyupsal', 128], ['Yangyum Woo Samgyupsal (beef)', 74], ['Daepae', 61], ['Yangyum Samgyupsal', 52], ['Moksal', 38], ['Gochujang Samgyupsal', 33]].map(([name, plates]) => ({ name, plates })),
  by_hour: [[11, 6], [12, 22], [13, 26], [14, 15], [15, 10], [16, 14], [17, 30], [18, 52], [19, 61], [20, 58], [21, 49], [22, 43]].map(([hour, plates]) => ({ hour, plates })), plates_per_pax: 2.1 }
const refillsX = { rounds: 171, grams: 57900, by_day: [[1, 1.7], [2, 1.9], [5, 2.0], [6, 2.3], [7, 1.8], [9, 2.0], [12, 2.4]].map(([d, r]) => ({ date: `2026-12-${String(d).padStart(2, '0')}`, plates: r * 50, guests: 50 })),
  per_table: [...Array(57)].map((_, i) => ({ date: '2026-12-12', table: String((i % 12) + 1), plates: i < 12 ? 1 + (i % 2) : i < 34 ? 3 + (i % 2) : i < 48 ? 5 + (i % 2) : i < 54 ? 7 + (i % 2) : 9 + (i % 3) })) }

const sales30 = { ...sales, days: [14, 15, 16, 17].map((d, k) => ({ business_date: `2026-12-${d}`, sessions: 10, pax: 40, gross: [25600, 21500, 33300, 29600][k], discounts: 0, net: [25600, 21500, 33300, 29600][k], vat: 0 })) }
const expSample = [
  ['2026-12-01', 'Wooden chopsticks (10 packs)', 'Shopee', '43444', 'cash', 'supplies', 490, null, null, false], ['2026-12-01', 'Staff meal', 'Monumento', '43445', 'cash', 'meal_allowance', 245, null, null, true],
  ['2026-12-02', 'Grocery', 'Cash & Carry', '43449', 'gcash', 'supplies', 4720.26, 410.83, '16479840', false], ['2026-12-03', 'Electric bill Oct 16 – Nov 15', 'Meralco', '43448', 'gcash', 'other', 74703.87, null, null, false],
  ['2026-12-03', 'Corn kernels', 'Chibi Variety', '43451', 'cash', 'ingredients', 135, 14.46, 'PR2612', false], ['2026-12-08', 'Meat delivery', 'PJC Meat Trading', '43465', 'bank', 'ingredients', 40300, null, null, false],
  ['2026-12-08', 'Delivery fee', null, null, 'unknown', 'other', 200, null, null, false]].map(([d, p, w, v, pm, c, a, vat, inv, shift], i) => ({
    id: String(i), business_date: d, particulars: p, place: w, voucher_no: v, pay_method: pm, category: c, amount: a, vat, invoice_no: inv, shift, source: i < 5 ? 'import' : 'app' }))
const TABS = ['Expenses (sample)', 'Sales (30 days, go-live Dec 14)', 'Sales summary', 'Average ingredient cost', 'Weekly usage tracker', 'Waste summary', 'Variance report', 'Refill analytics']
export default function DevReports() {
  const [t, setT] = useState(0)
  return (
    <div className="p-6 max-w-[1300px] mx-auto">
      <div className="mb-3 rounded-xl border border-amber-500/60 bg-amber-500/10 px-3 py-2 text-sm">Developer preview with SAMPLE data — not real numbers.</div>
      <div className="flex flex-wrap gap-2 mb-4">{TABS.map((n, i) => <button key={n} onClick={() => setT(i)} className={`rounded-xl px-3 h-9 border ${t === i ? 'border-gold-500 text-gold-200' : 'border-charcoal-700 text-silver'}`}>{n}</button>)}</div>
      {t === 0 && <ExpensesMonth all={expSample} q="" monthName="December 2026" onEdit={() => undefined} onVoid={() => undefined} />}
      {t === 1 && <SalesView d={sales30} prev={{ days: [] }} x={salesX} from="2026-11-19" to="2026-12-18" prevFrom="2026-10-20" setRange={() => undefined} />}
      {t === 2 && <SalesView d={sales} prev={prev} x={salesX} from="2026-12-07" to="2026-12-13" prevFrom="2026-11-30" setRange={() => undefined} />}
      {t === 3 && <AvgCostView d={cost} x={costX} />}
      {t === 4 && <UsageView d={usage} />}
      {t === 5 && <WasteView d={waste} x={wasteX} from="2026-12-07" to="2026-12-13" />}
      {t === 6 && <VarianceView d={variance} x={varianceX} />}
      {t === 7 && <RefillsView d={refills} x={refillsX} />}
    </div>
  )
}
