// COUNT-IMPORT-1: read a closing count from Taft's Excel inventory sheet (one tab per day, e.g. "DEC 15").
// Same rules as scripts/taft_import/build.py: each section's header row has OPENING / NEW… / (+) DISPATCH / CLOSING;
// the closing count is CLOSING plus (+) DISPATCH (meat the dispatch staff prepared, counted apart). Quantities are
// in the sheet's units (grams, pieces, packs, sacks), i.e. the items' base units.
import type { Sheet } from './xlsx'

/** Excel row ("SECTION#n/NAME") → item name in the system. Generated from scripts/taft_import/build.py (excel_map.json). */
export const EXCEL_ITEM: Record<string, string> = {
 "FROZEN MEATS/PORK BELLY": "Pork Belly (frozen)",
 "FROZEN MEATS/PORK SHOULDER": "Pork Shoulder (frozen)",
 "FROZEN MEATS/BEEF SHORTPLATE": "Beef Shortplate (frozen)",
 "FROZEN MEATS/CHICKEN": "Chicken (frozen)",
 "MEATS/SAMGYUPSAL": "Samgyupsal",
 "MEATS/DAEPAE": "Daepae",
 "MEATS/MOKSAL": "Moksal",
 "MEATS/Y SAM W SAUCE": "Yangyum Samgyupsal",
 "MEATS/GOCHUJANG W SAUCE": "Gochujang Samgyupsal",
 "MEATS/PLAIN BEEF": "Plain Beef",
 "MEATS/Y WOO BEEF W SAUCE": "Yangyum Woo Samgyupsal (beef)",
 "MEATS/ENOKI": "Enoki",
 "VEGGIES/LETTUCE": "Lettuce (fresh)",
 "VEGGIES/WHITE ONION": "White Onion",
 "VEGGIES/PEELED GARLIC": "Peeled Garlic",
 "VEGGIES/GINGER": "Ginger",
 "VEGGIES/CABBAGE": "Cabbage",
 "VEGGIES/CARROTS": "Carrots",
 "VEGGIES/ONION LEEKS": "Onion Leeks",
 "VEGGIES/POTATO MARBLE": "Potato Marble (raw)",
 "VEGGIES/RADDISH": "Radish (fresh)",
 "VEGGIES/ENOKI MUSHROOM": "Enoki Mushroom",
 "VEGGIES/EGGS": "Eggs",
 "SIDE DISH/CHICKEN": "Chicken Poppers",
 "SIDE DISH/MEAT BALLS": "Meatballs",
 "SIDE DISH/POTATO MARBLES": "Potato Marble",
 "SIDE DISH/FISHCAKE": "Fishcake",
 "SIDE DISH/JAPCHAE": "Japchae",
 "SIDE DISH/KIMCHI": "Kimchi",
 "SIDE DISH/RADDISH": "Radish",
 "SIDE DISH/KOREAN SALAD": "Korean Salad",
 "SIDE DISH/SLICED CHEESE": "Cheese",
 "SIDE DISH/STEAM EGG": "Steamed Egg",
 "SIDE DISH/LETTUCE": "Lettuce",
 "SAUCES/YANGYUM MEAT SAUCE": "Yangyum Meat Sauce",
 "SAUCES/GOCHUJANG MEAT SAUCE": "Gochujang Meat Sauce",
 "SAUCES/SAMJANG DIP SAUCE": "Ssamjang Dip Sauce",
 "SAUCES/BULGOGI DIP SAUCE": "Bulgogi Dip Sauce",
 "SAUCES/HOT DIP SAUCE": "Hot Dip Sauce",
 "LOCAL INGREDIENT/COKE 1.5": "Coke 1.5 L",
 "LOCAL INGREDIENT/SPRITE": "Sprite 1.5 L",
 "LOCAL INGREDIENT/ROYAL 1.5": "Royal 1.5 L",
 "LOCAL INGREDIENT/APPLE JUICE": "Apple Juice (1 L)",
 "LOCAL INGREDIENT/PINEAPPLE JUICE L": "Pineapple Juice (1 L)",
 "LOCAL INGREDIENT/SOY SAUCE": "Soy Sauce",
 "LOCAL INGREDIENT/VINEGAR": "Vinegar",
 "LOCAL INGREDIENT/WHITE SUGAR": "White Sugar",
 "LOCAL INGREDIENT/SEASONING SALT": "Seasoning Salt",
 "LOCAL INGREDIENT/SESAME OIL": "Sesame Oil",
 "LOCAL INGREDIENT/COOKING OIL": "Cooking Oil",
 "LOCAL INGREDIENT/KOREAN FISHCAKE": "Korean Fishcake (raw)",
 "LOCAL INGREDIENT/ICE CREAM POWDER": "Ice Cream Powder",
 "LOCAL INGREDIENT/ICE TEA POWDER": "Iced Tea Powder",
 "LOCAL INGREDIENT/MELTED CHEESE": "Melted Cheese",
 "LOCAL INGREDIENT/BUTTER": "Butter",
 "LOCAL INGREDIENT/RICE": "Rice",
 "KOREAN INGREDIENTS/PEAR JUICE": "Pear Juice",
 "KOREAN INGREDIENTS/ROCK SALT": "Rock Salt",
 "KOREAN INGREDIENTS/MULYOT": "Mulyeot (corn syrup)",
 "KOREAN INGREDIENTS/DASHIDA": "Dashida",
 "KOREAN INGREDIENTS/MSG": "MSG",
 "KOREAN INGREDIENTS/COOKING ALCOHOL": "Cooking Alcohol",
 "KOREAN INGREDIENTS/BLACK PEPPER": "Black Pepper",
 "KOREAN INGREDIENTS/FRYING POWDER": "Frying Powder",
 "KOREAN INGREDIENTS/THICK CHILI POWDER": "Thick Chili Powder",
 "KOREAN INGREDIENTS/CHILI POWDER": "Chili Powder",
 "KOREAN INGREDIENTS/CHILI PASTE": "Chili Paste (gochujang)",
 "KOREAN INGREDIENTS/SSAMJANG": "Ssamjang",
 "KOREAN INGREDIENTS/KIMCHI": "Kimchi (bulk)",
 "KOREAN INGREDIENTS/GLASS NOODLES": "Glass Noodles",
 "LOCAL INGREDIENT#2/PINEAPPLE JUICE": "Pineapple Juice (can)",
 "LOCAL INGREDIENT#2/COKE CAN": "Coke (can)",
 "LOCAL INGREDIENT#2/COKE ZERO": "Coke Zero (can)",
 "LOCAL INGREDIENT#2/SPRITE CAN": "Sprite (can)",
 "LOCAL INGREDIENT#2/ROYAL CAN": "Royal (can)",
 "LOCAL INGREDIENT#2/WATER BOTTLE": "Bottled Water",
 "JANITORIAL/ORDER SLIP": "Order Slip",
 "JANITORIAL/VOUCHER": "Voucher",
 "JANITORIAL/DISHWASHING LIQUID": "Dishwashing Liquid",
 "JANITORIAL/DETERGENT POWDER": "Detergent Powder",
 "JANITORIAL/ZONROX": "Zonrox (bleach)",
 "JANITORIAL/ALCOHOL 70%": "Alcohol 70%",
 "JANITORIAL/WOODEN CHOPSTICK": "Wooden Chopstick",
 "JANITORIAL/GARBAGE BAG XXL": "Garbage Bag XXL",
 "JANITORIAL/GARBAGE BAG L": "Garbage Bag L",
 "JANITORIAL/GARBAGE BAG SMALL": "Garbage Bag Small",
 "JANITORIAL/PRECUT NAPKIN": "Precut Napkin",
 "JANITORIAL/PAPER TOWEL": "Paper Towel",
 "JANITORIAL/ROLL TISSUE": "Roll Tissue",
 "JANITORIAL/SPONGE SCRUBBER": "Sponge Scrubber",
 "JANITORIAL/NET SPONGE": "Net Sponge",
 "JANITORIAL/STEEL SCRUBBER": "Steel Scrubber",
 "JANITORIAL/BLUE GLOVES": "Blue Gloves",
 "JANITORIAL/PLASTIC GLOVES": "Plastic Gloves",
 "JANITORIAL/MOP HANDLE": "Mop Handle",
 "JANITORIAL/MOP HEAD": "Mop Head",
 "JANITORIAL/THERMAL ROLL": "Thermal Roll",
 "JANITORIAL/SANITARY CAP": "Sanitary Cap",
 "JANITORIAL/SPIT GUARD MASK": "Spit Guard Mask",
 "JANITORIAL/BUTANE GAS": "Butane Gas",
 "JANITORIAL/VINYL GLOVES": "Vinyl Gloves",
 "JANITORIAL/FACE MASK": "Face Mask",
 "CHARCOAL/PREMIUM CHARCOAL": "Premium Charcoal",
 "CHARCOAL/LOCAL CHARCOAL": "Local Charcoal",
 "CHARCOAL/LPG": "LPG (50 kg tank)",
 "CHARCOAL/WATER BOTTLE": "Drinking Water (gallon)",
 "CHARCOAL/ICE TEA BOTTLE": "Iced Tea Bottle",
 "CHARCOAL/TUBE ICE": "Tube Ice",
 "CHARCOAL/IGNITER": "Igniter",
 "CHARCOAL/ALUMINUM FOIL": "Aluminum Foil",
 "CHARCOAL/TOOTHPICK": "Toothpick",
 "CHARCOAL/DOWNY": "Downy (fabric softener)",
 "CHARCOAL/SPRAY BOTTLE": "Spray Bottle",
 "CHARCOAL/BLUE BALDE": "Blue Pail",
 "DELIVERY MATERIALS/4 DIVISION BENTO": "4 Division Bento",
 "DELIVERY MATERIALS/5 DIVISION SOLO": "5 Division Solo",
 "DELIVERY MATERIALS/MEAT BOX (C201) CLAM SHELL": "Meat Box (C201 clamshell)",
 "DELIVERY MATERIALS/1000ML CONTAINER": "1000 ml Container",
 "DELIVERY MATERIALS/390CC PAPER BOWL": "390 cc Paper Bowl",
 "DELIVERY MATERIALS/30ML SAUCE CUP": "30 ml Sauce Cup",
 "DELIVERY MATERIALS/PAPER BAG #45": "Paper Bag #45",
 "DELIVERY MATERIALS/PAPER BAG #20": "Paper Bag #20",
 "DELIVERY MATERIALS/PLASTIC SPOON": "Plastic Spoon",
 "DELIVERY MATERIALS/PLASTIC FORK": "Plastic Fork",
 "DELIVERY MATERIALS/MEAT STICKER": "Meat Sticker",
 "DELIVERY MATERIALS/ICE CREAM CUP": "Ice Cream Cup",
 "DELIVERY MATERIALS/ICE CREAM SPOON": "Ice Cream Spoon",
 "DELIVERY MATERIALS/10*14 KIMCHI POUCH": "Kimchi Pouch 10×14",
 "DELIVERY MATERIALS/8*12 LETTUCE POUCH": "Lettuce Pouch 8×12",
 "DELIVERY MATERIALS/SANDO BAG MINI": "Sando Bag Mini",
 "DELIVERY MATERIALS/SANDO BAG MEDIUM": "Sando Bag Medium",
 "DELIVERY MATERIALS/SANDO BAG LARGE": "Sando Bag Large"
}

// drinks Taft stopped tracking (Dec 14): still on the sheet, not in the system
const RETIRED = new Set(['7 UP', 'MOUNTAIN DEW', 'PEPSI BLUE', 'PEPSI ZERO', 'MUG ROOTBEER'])
const norm = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim().toUpperCase()
const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null)

export type ExcelCount = { counts: Map<string, number>; blank: string[]; unmatched: string[] }

export function readCountSheet(ws: Sheet): ExcelCount {
  const counts = new Map<string, number>(), blank: string[] = [], unmatched: string[] = []
  const seen = new Map<string, number>()
  let section: string | null = null, title: string | null = null
  let col = { closing: 4, dispatch: -1 }
  for (const raw of ws.rows) {
    const row = [...raw, ...Array(10).fill(null)]
    const a = norm(row[0]), c = norm(row[2])
    if (c === 'OPENING') {
      const base = a || title || ''
      seen.set(base, (seen.get(base) ?? 0) + 1)
      section = seen.get(base) === 1 ? base : `${base}#${seen.get(base)}`
      const heads = row.map(norm)
      col = { closing: heads.findIndex((h) => h === 'CLOSING'), dispatch: heads.findIndex((h) => h.includes('DISPATCH')) }
      if (col.closing < 0) col.closing = 4
      continue
    }
    if (a && row.slice(1, 8).every((v) => v === null || v === '')) { title = a; continue }
    if (!section || !a) continue
    const item = EXCEL_ITEM[`${section}/${a}`]
    if (!item) { if (!RETIRED.has(a)) unmatched.push(`${section.split('#')[0]} / ${a}`); continue }
    const closing = num(row[col.closing]), disp = col.dispatch >= 0 ? num(row[col.dispatch]) : null
    if (closing === null && !disp) { blank.push(item); continue }
    counts.set(item, (closing ?? 0) + (disp ?? 0))
  }
  return { counts, blank, unmatched }
}

/** The day tabs ("DEC 15"), newest first as they are in the workbook. */
export const dayTabs = (sheets: Sheet[]) => sheets.filter((s) => /^[A-Z]{3,9}\s+\d{1,2}\s*$/i.test(s.name.trim()))
