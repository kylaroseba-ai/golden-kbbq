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
 "FROZEN MEATS/TRIMMINGS": "Trimmings (Meatballs)",
 "FROZEN MEATS/TRIMMINGS (MEATBALLS)": "Trimmings (Meatballs)",
 "LOCAL INGREDIENT/ICE CREAM CONE": "Ice Cream Cone",
 "LOCAL INGREDIENT/CORNSTARCH": "Cornstarch",
 "LOCAL INGREDIENT/KETCHUP": "Ketchup",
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
 "JANITORIAL/GARBAGE BAG L": "Garbage Bag XL",
 "JANITORIAL/GARBAGE BAG SMALL": "Garbage Bag Small",
 "JANITORIAL/PRECUT NAPKIN": "Precut Napkin",
 "JANITORIAL/PAPER TOWEL": "Paper Towel",
 "JANITORIAL/ROLL TISSUE": "Roll Tissue",
 "JANITORIAL/SPONGE SCRUBBER": "Sponge Scrubber",
 "JANITORIAL/NET SPONGE": "Net Sponge",
 "JANITORIAL/STEEL SCRUBBER": "Steel Scrubber",
 "JANITORIAL/BLUE GLOVES": "Black Gloves",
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

export type ExcelCount = { counts: Map<string, number>; blank: string[]; unmatched: string[]; areas: Map<string, Map<string, number>> }

export function readCountSheet(ws: Sheet): ExcelCount {
  const counts = new Map<string, number>(), blank: string[] = [], unmatched: string[] = []
  const areas = new Map<string, Map<string, number>>()
  const seen = new Map<string, number>()
  let section: string | null = null, title: string | null = null
  let col = { closing: 4, dispatch: -1, kitchen: -1 }
  for (const raw of ws.rows) {
    const row = [...raw, ...Array(10).fill(null)]
    const a = norm(row[0]), c = norm(row[2])
    if (c === 'OPENING') {
      const base = a || title || ''
      seen.set(base, (seen.get(base) ?? 0) + 1)
      section = seen.get(base) === 1 ? base : `${base}#${seen.get(base)}`
      const heads = row.map(norm)
      col = { closing: heads.findIndex((h) => h === 'CLOSING'), dispatch: heads.findIndex((h) => h.includes('DISPATCH')),
              kitchen: heads.findIndex((h) => h === 'KITCHEN') }
      if (col.closing < 0) col.closing = 4
      continue
    }
    if (a && row.slice(1, 8).every((v) => v === null || v === '')) { title = a; continue }
    if (!section || !a) continue
    const item = EXCEL_ITEM[`${section}/${a}`]
    if (!item) { if (!RETIRED.has(a)) unmatched.push(`${section.split('#')[0]} / ${a}`); continue }
    const closing = num(row[col.closing]), disp = col.dispatch >= 0 ? num(row[col.dispatch]) : null
    if (col.kitchen >= 0) {
      // Dec 16 layout: DISPATCH and KITCHEN columns, and CLOSING is already their total (don't add dispatch twice)
      const kit = num(row[col.kitchen])
      if (closing === null && disp === null && kit === null) { blank.push(item); continue }
      counts.set(item, closing ?? (disp ?? 0) + (kit ?? 0))
      // the two columns go in the Dispatch and Kitchen boxes (when CLOSING is their total)
      if ((disp !== null || kit !== null) && (closing === null || Math.abs((disp ?? 0) + (kit ?? 0) - closing) < 0.001))
        areas.set(item, new Map([['dispatch', disp ?? 0], ['kitchen', kit ?? 0]]))
      continue
    }
    if (closing === null && !disp) { blank.push(item); continue }
    counts.set(item, (closing ?? 0) + (disp ?? 0))
  }
  return { counts, blank, unmatched, areas }
}

/** The day tabs ("DEC 15"), newest first as they are in the workbook. */
export const dayTabs = (sheets: Sheet[]) => sheets.filter((s) => /^[A-Z]{3,9}\s+\d{1,2}\s*$/i.test(s.name.trim()))

// INV-SHEET4-1: the area layout ("Sheet4", Dec 16): column A = KITCHEN / DISPATCH (banner rows switch area), item names
// in column B, OPENING in column D, "(+DISPATCH)" and CLOSING after it. The same item may be counted in two areas.
/** "area/SECTION/NAME" → item. Generated from scripts/taft_import/sheet4_map.py. */
export const SHEET4_ITEM: Record<string, string> = {
 "kitchen/FROZEN MEATS/PORK BELLY": "Pork Belly (frozen)",
 "kitchen/FROZEN MEATS/PORK SHOULDER": "Pork Shoulder (frozen)",
 "kitchen/FROZEN MEATS/BEEF SHORTPLATE": "Beef Shortplate (frozen)",
 "kitchen/FROZEN MEATS/CHICKEN": "Chicken (frozen)",
 "kitchen/FROZEN MEATS/TRIMMINGS (MEATBALLS)": "Trimmings (Meatballs)",
 "kitchen/READY TO COOK/CHICKEN MARINATED": "Chicken Marinated",
 "kitchen/READY TO COOK/MEATBALLS": "Meatballs (ready to cook)",
 "kitchen/READY TO COOK/STEAM EGG": "Steamed Egg",
 "kitchen/VEGGIES/LETTUCE": "Lettuce (fresh)",
 "kitchen/VEGGIES/LETTUCE SMALL LEAVES": "Lettuce Small Leaves",
 "kitchen/VEGGIES/WHITE ONION": "White Onion",
 "kitchen/VEGGIES/PEELED GARLIC": "Peeled Garlic",
 "kitchen/VEGGIES/GINGER": "Ginger",
 "kitchen/VEGGIES/CABBAGE": "Cabbage",
 "kitchen/VEGGIES/CARROTS": "Carrots",
 "kitchen/VEGGIES/ONION LEEKS": "Onion Leeks",
 "kitchen/VEGGIES/POTATO MARBLE": "Potato Marble (raw)",
 "kitchen/VEGGIES/RADDISH": "Radish (fresh)",
 "kitchen/VEGGIES/CUCUMBER": "Cucumber",
 "kitchen/VEGGIES/ENOKI MUSHROOM": "Enoki Mushroom",
 "kitchen/VEGGIES/EGGS": "Eggs",
 "kitchen/SAUCES/YANGYUM MEAT SAUCE": "Yangyum Meat Sauce",
 "kitchen/SAUCES/GOCHUJANG MEAT SAUCE": "Gochujang Meat Sauce",
 "kitchen/SAUCES/SAMJANG DIP SAUCE": "Ssamjang Dip Sauce",
 "kitchen/SAUCES/BULGOGI DIP SAUCE": "Bulgogi Dip Sauce",
 "kitchen/SAUCES/HOT DIP SAUCE": "Hot Dip Sauce",
 "kitchen/LOCAL INGREDIENT/COKE 1.5": "Coke 1.5 L",
 "kitchen/LOCAL INGREDIENT/SPRITE": "Sprite 1.5 L",
 "kitchen/LOCAL INGREDIENT/ROYAL 1.5": "Royal 1.5 L",
 "kitchen/LOCAL INGREDIENT/APPLE JUICE": "Apple Juice (1 L)",
 "kitchen/LOCAL INGREDIENT/PINEAPPLE JUICE L": "Pineapple Juice (1 L)",
 "kitchen/LOCAL INGREDIENT/SOY SAUCE": "Soy Sauce",
 "kitchen/LOCAL INGREDIENT/VINEGAR": "Vinegar",
 "kitchen/LOCAL INGREDIENT/WHITE SUGAR": "White Sugar",
 "kitchen/LOCAL INGREDIENT/SEASONING SALT": "Seasoning Salt",
 "kitchen/LOCAL INGREDIENT/SESAME OIL": "Sesame Oil",
 "kitchen/LOCAL INGREDIENT/COOKING OIL": "Cooking Oil",
 "kitchen/LOCAL INGREDIENT/KOREAN FISHCAKE": "Korean Fishcake (raw)",
 "kitchen/LOCAL INGREDIENT/ICE CREAM CONE": "Ice Cream Cone",
 "kitchen/LOCAL INGREDIENT/ICE CREAM POWDER": "Ice Cream Powder",
 "kitchen/LOCAL INGREDIENT/ICE TEA POWDER": "Iced Tea Powder",
 "kitchen/LOCAL INGREDIENT/MELTED CHEESE": "Melted Cheese",
 "kitchen/LOCAL INGREDIENT/CORNSTARCH": "Cornstarch",
 "kitchen/LOCAL INGREDIENT/RICE": "Rice",
 "kitchen/LOCAL INGREDIENT/BUTTER": "Butter",
 "kitchen/LOCAL INGREDIENT/KETCHUP": "Ketchup",
 "kitchen/KOREAN INGREDIENTS/PEAR JUICE": "Pear Juice",
 "kitchen/KOREAN INGREDIENTS/ROCK SALT": "Rock Salt",
 "kitchen/KOREAN INGREDIENTS/MULYOT": "Mulyeot (corn syrup)",
 "kitchen/KOREAN INGREDIENTS/DASHIDA": "Dashida",
 "kitchen/KOREAN INGREDIENTS/MSG": "MSG",
 "kitchen/KOREAN INGREDIENTS/COOKING ALCOHOL": "Cooking Alcohol",
 "kitchen/KOREAN INGREDIENTS/BLACK PEPPER": "Black Pepper",
 "kitchen/KOREAN INGREDIENTS/FRYING POWDER": "Frying Powder",
 "kitchen/KOREAN INGREDIENTS/THICK CHILI POWDER": "Thick Chili Powder",
 "kitchen/KOREAN INGREDIENTS/CHILI POWDER": "Chili Powder",
 "kitchen/KOREAN INGREDIENTS/CHILI PASTE": "Chili Paste (gochujang)",
 "kitchen/KOREAN INGREDIENTS/SSAMJANG": "Ssamjang",
 "kitchen/KOREAN INGREDIENTS/KIMCHI": "Kimchi (bulk)",
 "kitchen/KOREAN INGREDIENTS/GLASS NOODLES": "Glass Noodles",
 "dispatch/MEATS/SAMGYUPSAL": "Samgyupsal",
 "dispatch/MEATS/DAEPAE": "Daepae",
 "dispatch/MEATS/ENOKI": "Enoki",
 "dispatch/MEATS/GOCHUJANG W SAUCE": "Gochujang Samgyupsal",
 "dispatch/MEATS/Y SAM W SAUCE": "Yangyum Samgyupsal",
 "dispatch/MEATS/MOKSAL": "Moksal",
 "dispatch/MEATS/PLAIN BEEF": "Plain Beef",
 "dispatch/MEATS/Y WOO BEEF W SAUCE": "Yangyum Woo Samgyupsal (beef)",
 "dispatch/SIDE DISH/CHICKEN": "Chicken Poppers",
 "dispatch/SIDE DISH/MEAT BALLS": "Meatballs",
 "dispatch/SIDE DISH/POTATO MARBLES": "Potato Marble",
 "dispatch/SIDE DISH/FISHCAKE": "Fishcake",
 "dispatch/SIDE DISH/JAPCHAE": "Japchae",
 "dispatch/SIDE DISH/KIMCHI": "Kimchi",
 "dispatch/SIDE DISH/RADDISH": "Radish",
 "dispatch/SIDE DISH/KOREAN SALAD": "Korean Salad",
 "dispatch/SIDE DISH/SLICED CHEESE": "Cheese",
 "dispatch/SIDE DISH/SALAD": "Salad",
 "dispatch/SAUCES/THOUSAND ISLAND DRESSING": "Thousand Island Dressing",
 "dispatch/SAUCES/SAMJANG DIP SAUCE": "Ssamjang Dip Sauce",
 "dispatch/SAUCES/BULGOGI DIP SAUCE": "Bulgogi Dip Sauce",
 "dispatch/SAUCES/HOT DIP SAUCE": "Hot Dip Sauce",
 "dispatch/DELIVERY MATERIALS/4 DIVISION BENTO": "4 Division Bento",
 "dispatch/DELIVERY MATERIALS/5 DIVISION SOLO": "5 Division Solo",
 "dispatch/DELIVERY MATERIALS/MEAT BOX": "Meat Box (C201 clamshell)",
 "dispatch/DELIVERY MATERIALS/1000ML CONTAINER": "1000 ml Container",
 "dispatch/DELIVERY MATERIALS/390CC PAPER BOWL": "390 cc Paper Bowl",
 "dispatch/DELIVERY MATERIALS/30ML SAUCE CUP": "30 ml Sauce Cup",
 "dispatch/DELIVERY MATERIALS/PAPER BAG #45": "Paper Bag #45",
 "dispatch/DELIVERY MATERIALS/PAPER BAG #20": "Paper Bag #20",
 "dispatch/DELIVERY MATERIALS/PLASTIC SPOON": "Plastic Spoon",
 "dispatch/DELIVERY MATERIALS/PLASTIC FORK": "Plastic Fork",
 "dispatch/DELIVERY MATERIALS/MEAT STICKER": "Meat Sticker",
 "dispatch/DELIVERY MATERIALS/ICE CREAM CUP": "Ice Cream Cup",
 "dispatch/DELIVERY MATERIALS/ICE CREAM SPOON": "Ice Cream Spoon",
 "dispatch/DELIVERY MATERIALS/10*14 KIMCHI POUCH": "Kimchi Pouch 10×14",
 "dispatch/DELIVERY MATERIALS/8*12 LETTUCE POUCH": "Lettuce Pouch 8×12",
 "cashier/BEVERAGE/PINEAPPLE JUICE": "Pineapple Juice (can)",
 "cashier/BEVERAGE/COKE CAN": "Coke (can)",
 "cashier/BEVERAGE/COKE ZERO": "Coke Zero (can)",
 "cashier/BEVERAGE/SPRITE CAN": "Sprite (can)",
 "cashier/BEVERAGE/ROYAL CAN": "Royal (can)",
 "cashier/BEVERAGE/WATER BOTTLE": "Bottled Water",
 "cashier/JANITORIAL/ORDER SLIP": "Order Slip",
 "cashier/JANITORIAL/VOUCHER": "Voucher",
 "cashier/JANITORIAL/DISHWASHING LIQUID": "Dishwashing Liquid",
 "cashier/JANITORIAL/DETERGENT POWDER": "Detergent Powder",
 "cashier/JANITORIAL/ALCOHOL 70%": "Alcohol 70%",
 "cashier/JANITORIAL/WOODEN CHOPSTICK": "Wooden Chopstick",
 "cashier/JANITORIAL/GARBAGE BAG XXL": "Garbage Bag XXL",
 "cashier/JANITORIAL/GARBAGE BAG XL": "Garbage Bag XL",
 "cashier/JANITORIAL/GARBAGE BAG SMALL": "Garbage Bag Small",
 "cashier/JANITORIAL/PRECUT NAPKIN": "Precut Napkin",
 "cashier/JANITORIAL/PAPER TOWEL": "Paper Towel",
 "cashier/JANITORIAL/ROLL TISSUE": "Roll Tissue",
 "cashier/JANITORIAL/SPONGE SCRUBBER": "Sponge Scrubber",
 "cashier/JANITORIAL/STEEL SCRUBBER": "Steel Scrubber",
 "cashier/JANITORIAL/BLACK GLOVES": "Black Gloves",
 "cashier/JANITORIAL/PLASTIC GLOVES": "Plastic Gloves",
 "cashier/JANITORIAL/MOP HANDLE": "Mop Handle",
 "cashier/JANITORIAL/MOP HEAD": "Mop Head",
 "cashier/JANITORIAL/THERMAL ROLL": "Thermal Roll",
 "cashier/JANITORIAL/SANITARY CAP": "Sanitary Cap",
 "cashier/JANITORIAL/SPIT GUARD MASK": "Spit Guard Mask",
 "cashier/JANITORIAL/BUTANE GAS": "Butane Gas",
 "cashier/JANITORIAL/VINYL GLOVES": "Vinyl Gloves",
 "cashier/JANITORIAL/FACE MASK": "Face Mask",
 "cashier/CHARCOAL/PREMIUM CHARCOAL": "Premium Charcoal",
 "cashier/CHARCOAL/LOCAL CHARCOAL": "Local Charcoal",
 "cashier/CHARCOAL/LPG": "LPG (50 kg tank)",
 "cashier/CHARCOAL/WATER BOTTLE": "Drinking Water (gallon)",
 "cashier/CHARCOAL/ICE TEA BOTTLE": "Iced Tea Bottle",
 "cashier/CHARCOAL/TUBE ICE": "Tube Ice",
 "cashier/CHARCOAL/IGNITER": "Igniter",
 "cashier/CHARCOAL/ALUMINUM FOIL": "Aluminum Foil",
 "cashier/CHARCOAL/TOOTHPICK": "Toothpick",
 "cashier/CHARCOAL/DOWNY": "Downy (fabric softener)",
 "cashier/CHARCOAL/SPRAY BOTTLE": "Spray Bottle",
 "cashier/CHARCOAL/BLUE BALDE": "Blue Pail"
}

export type AreaCount = { counts: Map<string, Map<string, number>>; blank: string[]; unmatched: string[] }

export function readAreaSheet(ws: Sheet): AreaCount {
  const counts = new Map<string, Map<string, number>>(), blank: string[] = [], unmatched: string[] = []
  let area = 'kitchen', section: string | null = null, title: string | null = null
  let col = { closing: 6, dispatch: -1 }
  for (const raw of ws.rows) {
    const row = [...raw, ...Array(12).fill(null)]
    const a = norm(row[0]), b = norm(row[1]), d = norm(row[3])
    if (a.startsWith('KITCHEN')) area = 'kitchen'
    else if (a.startsWith('DISPATCH')) area = 'dispatch'
    if (b.includes('DISPATCH INVENTORY')) { area = 'dispatch'; continue }
    if (b.includes("CASHIER")) { area = 'cashier'; continue }
    if (d === 'OPENING') {
      section = b || title || ''
      const heads = row.map(norm)
      col = { closing: heads.findIndex((h) => h === 'CLOSING'), dispatch: heads.findIndex((h, i) => i > 3 && h.includes('DISPATCH')) }   // column A holds the area name
      if (col.closing < 0) col.closing = 6
      continue
    }
    if (b && row.slice(2, 9).every((v) => v === null || v === '')) { title = b; continue }
    if (!section || !b) continue
    const item = SHEET4_ITEM[`${area}/${section}/${b}`]
    if (!item) { unmatched.push(`${area} / ${section} / ${b}`); continue }
    const closing = num(row[col.closing]), disp = col.dispatch >= 0 ? num(row[col.dispatch]) : null
    if (closing === null && !disp) { if (!counts.has(item)) blank.push(item); continue }
    // a ready meat's "(+DISPATCH)" is the dispatch's share; its CLOSING is the kitchen backup
    const byArea = counts.get(item) ?? new Map<string, number>()
    if (disp && closing !== null && area === 'dispatch' && section === 'MEATS') { byArea.set('kitchen', (byArea.get('kitchen') ?? 0) + closing); byArea.set('dispatch', (byArea.get('dispatch') ?? 0) + disp) }
    else byArea.set(area, (byArea.get(area) ?? 0) + (closing ?? 0) + (disp ?? 0))
    counts.set(item, byArea)
    const bi = blank.indexOf(item); if (bi >= 0) blank.splice(bi, 1)
  }
  return { counts, blank, unmatched }
}

/** Area layout if a header row has OPENING in column D (old day tabs have it in column C). */
export const isAreaSheet = (ws: Sheet) => ws.rows.some((r) => norm(r[3]) === 'OPENING')

/** Tabs to offer: day tabs ("DEC 15") and area sheets ("Sheet4"). */
export const countTabs = (sheets: Sheet[]) => sheets.filter((s) => /^[A-Z]{3,9}\s+\d{1,2}\s*$/i.test(s.name.trim()) || isAreaSheet(s))
