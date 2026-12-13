"""Build SQL that loads Taft's real data from the two Excel workbooks Taft uses today.

    python -I scripts/taft_import/build.py <inventory.xlsx> <daily-sales.xlsx> <out-dir>

Writes three files (the out-dir is git-ignored because they hold business data):
  taft_setup.sql          branch rename, tables, inventory items, suppliers, prep recipes, menu, discounts, staff.
                          Safe to re-run; works on TEST now and on PROD later (it updates what exists, adds what's missing).
  taft_opening_stock.sql  TEST only: stock on hand = Taft's closing count on the last inventory sheet (Oct 29).
                          PROD gets a real opening count on go-live day instead.
  taft_cost_backfill.sql  TEST only: a starting cost for items whose stock has none yet (COST-1).
  taft_sales_history.sql  TEST only: every table from the daily sales sheets since the ₱649 price list (May 1),
                          as closed bills, so the system's reports can be checked against the Excel totals.
  import_report.md        what was loaded, what was guessed, and rows where the Excel doesn't add up.
"""
import datetime as dt
import json
import os
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

import openpyxl

INV, SALES, OUT = sys.argv[1], sys.argv[2], Path(sys.argv[3])
OUT.mkdir(parents=True, exist_ok=True)
YEAR = 2026
report: list[str] = []

# ───────────────────────── Inventory items ─────────────────────────
# (section in the Excel, Excel name) → item in the system. Names already used by the PROD setup are kept so this
# script updates them instead of adding duplicates.
# fields: name, category, stage, base unit, count unit, factor, extra flags
G = ("g", "kg", 1000)
PC = ("pc", "pc", 1)
PACK = ("pc", "pack", 1)
SACK = ("pc", "sack", 1)
MEAT = {"refill": True, "meat": True, "watch": True, "expiry": True, "shelf": 3}
SIDE = {"refill": True, "gpp": 50}
# Grams per plate = averages Kyla weighed at Taft on Dec 7 (4–8 plates each; dispatch has no scale, plates are eyeballed).
GPP = {"Samgyupsal": 67, "Daepae": 70, "Moksal": 73, "Yangyum Samgyupsal": 108.3, "Gochujang Samgyupsal": 130,
       "Woo Samgyupsal (beef)": 87.3, "Yangyum Woo Samgyupsal (beef)": 137.6, "Enoki": 52.2,
       "Fishcake": 43.6, "Potato Marble": 81.6, "Japchae": 66, "Meatballs": 48.3, "Chicken Poppers": 54, "Kimchi": 43.7,
       "Radish": 10.8, "Korean Salad": 22.8, "Onion Leeks": 21.7, "Lettuce": 39.6, "Cheese": 52.5,
       # the 3 dips come on one plate that weighs 17.2 g in all
       "Ssamjang Dip Sauce": 5.733, "Bulgogi Dip Sauce": 5.733, "Hot Dip Sauce": 5.733,
       "Steamed Egg": 50}

ITEMS = [
    # section, excel name, system name, category, stage, unit, flags
    ("FROZEN MEATS", "PORK BELLY", "Pork Belly (frozen)", "Frozen Meats", "raw", G, {"watch": True, "expiry": True, "shelf": 90, "near": 7}),
    ("FROZEN MEATS", "PORK SHOULDER", "Pork Shoulder (frozen)", "Frozen Meats", "raw", G, {"watch": True, "expiry": True, "shelf": 90, "near": 7}),
    ("FROZEN MEATS", "BEEF SHORTPLATE", "Beef Shortplate (frozen)", "Frozen Meats", "raw", G, {"watch": True, "expiry": True, "shelf": 90, "near": 7}),
    ("FROZEN MEATS", "CHICKEN", "Chicken (frozen)", "Frozen Meats", "raw", G, {"expiry": True, "shelf": 90, "near": 7}),

    ("MEATS", "SAMGYUPSAL", "Samgyupsal", "Ready-to-Serve Meats", "prepared", G, {**MEAT, "gpp": 80}),
    ("MEATS", "DAEPAE", "Daepae", "Ready-to-Serve Meats", "prepared", G, {**MEAT, "gpp": 80}),
    ("MEATS", "MOKSAL", "Moksal", "Ready-to-Serve Meats", "prepared", G, {**MEAT, "gpp": 80}),
    ("MEATS", "Y SAM W SAUCE", "Yangyum Samgyupsal", "Ready-to-Serve Meats", "prepared", G, {**MEAT, "gpp": 120}),
    ("MEATS", "GOCHUJANG W SAUCE", "Gochujang Samgyupsal", "Ready-to-Serve Meats", "prepared", G, {**MEAT, "gpp": 120}),
    ("MEATS", "PLAIN BEEF", "Woo Samgyupsal (beef)", "Ready-to-Serve Meats", "prepared", G, {**MEAT, "gpp": 80}),
    ("MEATS", "Y WOO BEEF W SAUCE", "Yangyum Woo Samgyupsal (beef)", "Ready-to-Serve Meats", "prepared", G, {**MEAT, "gpp": 120}),
    ("MEATS", "ENOKI", "Enoki", "Ready-to-Serve Meats", "prepared", G, {"refill": True, "gpp": 50, "expiry": True, "shelf": 3,
                                                                          "meat": True, "set_choice": False}),   # REFILL-3: a meat refill, not a set choice

    ("VEGGIES", "LETTUCE", "Lettuce (fresh)", "Vegetables", "raw", G, {"expiry": True, "shelf": 5}),
    ("VEGGIES", "WHITE ONION", "White Onion", "Vegetables", "raw", G, {}),
    ("VEGGIES", "PEELED GARLIC", "Peeled Garlic", "Vegetables", "raw", G, {}),
    ("VEGGIES", "GINGER", "Ginger", "Vegetables", "raw", G, {}),
    ("VEGGIES", "CABBAGE", "Cabbage", "Vegetables", "raw", G, {"expiry": True, "shelf": 7}),
    ("VEGGIES", "CARROTS", "Carrots", "Vegetables", "raw", G, {}),
    ("VEGGIES", "ONION LEEKS", "Onion Leeks", "Vegetables", "raw", G, {"expiry": True, "shelf": 5, "refill": True}),   # served as a side (Dec 7)
    ("VEGGIES", "POTATO MARBLE", "Potato Marble (raw)", "Vegetables", "raw", G, {}),
    ("VEGGIES", "RADDISH", "Radish (fresh)", "Vegetables", "raw", G, {}),
    ("VEGGIES", "ENOKI MUSHROOM", "Enoki Mushroom", "Vegetables", "raw", PACK, {"expiry": True, "shelf": 7}),
    ("VEGGIES", "EGGS", "Eggs", "Vegetables", "raw", PC, {}),

    ("SIDE DISH", "CHICKEN", "Chicken Poppers", "Side Dishes", "prepared", G, SIDE),
    ("SIDE DISH", "MEAT BALLS", "Meatballs", "Side Dishes", "prepared", G, SIDE),
    ("SIDE DISH", "POTATO MARBLES", "Potato Marble", "Side Dishes", "prepared", G, SIDE),
    ("SIDE DISH", "FISHCAKE", "Fishcake", "Side Dishes", "prepared", G, SIDE),
    ("SIDE DISH", "JAPCHAE", "Japchae", "Side Dishes", "prepared", G, SIDE),
    ("SIDE DISH", "KIMCHI", "Kimchi", "Side Dishes", "prepared", G, {**SIDE, "watch": True}),
    ("SIDE DISH", "RADDISH", "Radish", "Side Dishes", "prepared", G, SIDE),
    ("SIDE DISH", "KOREAN SALAD", "Korean Salad", "Side Dishes", "prepared", G, SIDE),
    ("SIDE DISH", "SLICED CHEESE", "Cheese", "Side Dishes", "prepared", G, SIDE),
    ("SIDE DISH", "STEAM EGG", "Steamed Egg", "Side Dishes", "prepared", G, {**SIDE, "station": "kitchen"}),
    ("SIDE DISH", "LETTUCE", "Lettuce", "Side Dishes", "prepared", G, {**SIDE, "expiry": True, "shelf": 3}),

    ("SAUCES", "YANGYUM MEAT SAUCE", "Yangyum Meat Sauce", "Sauces", "prepared", G, {}),
    ("SAUCES", "GOCHUJANG MEAT SAUCE", "Gochujang Meat Sauce", "Sauces", "prepared", G, {}),
    ("SAUCES", "SAMJANG DIP SAUCE", "Ssamjang Dip Sauce", "Sauces", "prepared", G, {"refill": True, "plate": "Dip plate"}),
    ("SAUCES", "BULGOGI DIP SAUCE", "Bulgogi Dip Sauce", "Sauces", "prepared", G, {"refill": True, "plate": "Dip plate"}),
    ("SAUCES", "HOT DIP SAUCE", "Hot Dip Sauce", "Sauces", "prepared", G, {"refill": True, "plate": "Dip plate"}),

    ("LOCAL INGREDIENT", "COKE 1.5", "Coke 1.5 L", "Drinks", "resale", PC, {}),
    ("LOCAL INGREDIENT", "SPRITE", "Sprite 1.5 L", "Drinks", "resale", PC, {}),
    ("LOCAL INGREDIENT", "ROYAL 1.5", "Royal 1.5 L", "Drinks", "resale", PC, {}),
    ("LOCAL INGREDIENT", "APPLE JUICE", "Apple Juice (1 L)", "Drinks", "resale", PC, {}),
    ("LOCAL INGREDIENT", "PINEAPPLE JUICE L", "Pineapple Juice (1 L)", "Drinks", "resale", PC, {}),
    ("LOCAL INGREDIENT", "SOY SAUCE", "Soy Sauce", "Pantry & Condiments", "raw", G, {}),
    ("LOCAL INGREDIENT", "VINEGAR", "Vinegar", "Pantry & Condiments", "raw", G, {}),
    ("LOCAL INGREDIENT", "WHITE SUGAR", "White Sugar", "Pantry & Condiments", "raw", G, {}),
    ("LOCAL INGREDIENT", "SEASONING SALT", "Seasoning Salt", "Pantry & Condiments", "raw", G, {}),
    ("LOCAL INGREDIENT", "SESAME OIL", "Sesame Oil", "Pantry & Condiments", "raw", G, {}),
    ("LOCAL INGREDIENT", "COOKING OIL", "Cooking Oil", "Pantry & Condiments", "raw", G, {}),
    ("LOCAL INGREDIENT", "KOREAN FISHCAKE", "Korean Fishcake (raw)", "Pantry & Condiments", "raw", G, {}),
    ("LOCAL INGREDIENT", "ICE CREAM POWDER", "Ice Cream Powder", "Pantry & Condiments", "raw", PACK, {}),
    ("LOCAL INGREDIENT", "ICE TEA POWDER", "Iced Tea Powder", "Pantry & Condiments", "raw", PACK, {}),
    ("LOCAL INGREDIENT", "MELTED CHEESE", "Melted Cheese", "Pantry & Condiments", "raw", G, {}),
    ("LOCAL INGREDIENT", "BUTTER", "Butter", "Pantry & Condiments", "raw", PC, {}),
    ("LOCAL INGREDIENT", "RICE", "Rice (uncooked)", "Pantry & Condiments", "raw", G, {"watch": True}),

    ("KOREAN INGREDIENTS", "PEAR JUICE", "Pear Juice", "Korean Ingredients", "raw", PC, {}),
    ("KOREAN INGREDIENTS", "ROCK SALT", "Rock Salt", "Korean Ingredients", "raw", G, {}),
    ("KOREAN INGREDIENTS", "MULYOT", "Mulyeot (corn syrup)", "Korean Ingredients", "raw", G, {}),
    ("KOREAN INGREDIENTS", "DASHIDA", "Dashida", "Korean Ingredients", "raw", G, {}),
    ("KOREAN INGREDIENTS", "MSG", "MSG", "Korean Ingredients", "raw", G, {}),
    ("KOREAN INGREDIENTS", "COOKING ALCOHOL", "Cooking Alcohol", "Korean Ingredients", "raw", G, {}),
    ("KOREAN INGREDIENTS", "BLACK PEPPER", "Black Pepper", "Korean Ingredients", "raw", G, {}),
    ("KOREAN INGREDIENTS", "FRYING POWDER", "Frying Powder", "Korean Ingredients", "raw", G, {}),
    ("KOREAN INGREDIENTS", "THICK CHILI POWDER", "Thick Chili Powder", "Korean Ingredients", "raw", G, {}),
    ("KOREAN INGREDIENTS", "CHILI POWDER", "Chili Powder", "Korean Ingredients", "raw", G, {}),
    ("KOREAN INGREDIENTS", "CHILI PASTE", "Chili Paste (gochujang)", "Korean Ingredients", "raw", G, {}),
    ("KOREAN INGREDIENTS", "SSAMJANG", "Ssamjang", "Korean Ingredients", "raw", G, {}),
    ("KOREAN INGREDIENTS", "KIMCHI", "Kimchi (bulk)", "Korean Ingredients", "raw", G, {"watch": True}),
    ("KOREAN INGREDIENTS", "GLASS NOODLES", "Glass Noodles", "Korean Ingredients", "raw", G, {}),

    # RECIPE-2 (Dec 7): ingredients in JD's batch recipes that Taft's inventory sheet doesn't list yet
    ("RECIPE-2", "ALL PURPOSE FLOUR", "All-purpose Flour", "Pantry & Condiments", "raw", G, {}),
    ("RECIPE-2", "SALT", "Salt", "Pantry & Condiments", "raw", G, {}),
    ("RECIPE-2", "KETCHUP", "Ketchup", "Pantry & Condiments", "raw", G, {}),
    ("RECIPE-2", "CORNSTARCH", "Cornstarch", "Pantry & Condiments", "raw", G, {}),
    ("RECIPE-2", "GROUND MEAT", "Ground Meat", "Frozen Meats", "raw", G, {"expiry": True, "shelf": 90, "near": 7}),

    ("LOCAL INGREDIENT#2", "PINEAPPLE JUICE", "Pineapple Juice (can)", "Drinks", "resale", PC, {}),
    ("LOCAL INGREDIENT#2", "7 UP", "7 Up (can)", "Drinks", "resale", PC, {}),
    ("LOCAL INGREDIENT#2", "MOUNTAIN DEW", "Mountain Dew (can)", "Drinks", "resale", PC, {}),
    ("LOCAL INGREDIENT#2", "PEPSI BLUE", "Pepsi Blue (can)", "Drinks", "resale", PC, {}),
    ("LOCAL INGREDIENT#2", "PEPSI ZERO", "Pepsi Zero (can)", "Drinks", "resale", PC, {}),
    ("LOCAL INGREDIENT#2", "MUG ROOTBEER", "Mug Root Beer (can)", "Drinks", "resale", PC, {}),
    ("LOCAL INGREDIENT#2", "COKE CAN", "Coke (can)", "Drinks", "resale", PC, {}),
    ("LOCAL INGREDIENT#2", "COKE ZERO", "Coke Zero (can)", "Drinks", "resale", PC, {}),
    ("LOCAL INGREDIENT#2", "SPRITE CAN", "Sprite (can)", "Drinks", "resale", PC, {}),
    ("LOCAL INGREDIENT#2", "ROYAL CAN", "Royal (can)", "Drinks", "resale", PC, {}),
    ("LOCAL INGREDIENT#2", "WATER BOTTLE", "Bottled Water", "Drinks", "resale", PC, {}),
]
SUPPLY_SECTIONS = {
    "JANITORIAL": ("Janitorial & Cleaning", PC),
    "CHARCOAL": ("Charcoal, Gas & Ice", PC),
    "DELIVERY MATERIALS": ("Take-out & Delivery Packaging", PC),
}
SUPPLY_UNITS = {"WOODEN CHOPSTICK": PACK,  # a pack is one pair (Kyla, Nov 30)
                "PREMIUM CHARCOAL": SACK, "LOCAL CHARCOAL": SACK, "TUBE ICE": SACK, "LPG": ("pc", "tank", 1),
                "ICE CREAM SPOON": PACK, "10*14 KIMCHI POUCH": PACK, "8*12 LETTUCE POUCH": PACK}
SUPPLY_RENAME = {"BLUE BALDE": "Blue Pail", "ZONROX": "Zonrox (bleach)", "DOWNY": "Downy (fabric softener)",
                 "WATER BOTTLE": "Drinking Water (gallon)", "ICE TEA BOTTLE": "Iced Tea Bottle", "LPG": "LPG (50 kg tank)",
                 "MEAT BOX (C201) CLAM SHELL": "Meat Box (C201 clamshell)", "30ML SAUCE CUP": "30 ml Sauce Cup",
                 "1000ML CONTAINER": "1000 ml Container", "390CC PAPER BOWL": "390 cc Paper Bowl",
                 "10*14 KIMCHI POUCH": "Kimchi Pouch 10×14", "8*12 LETTUCE POUCH": "Lettuce Pouch 8×12"}

# Average buying prices (₱ per kg) from the inventory file's October price summary ("Sheet4").
# Prepared meats take the cost of the raw meat in them; sauce cost is not known yet, so marinated cuts are slightly low.
COST_PER_G = {
    "Pork Belly (frozen)": 316.25 / 1000, "Pork Shoulder (frozen)": 283.75 / 1000,
    "Beef Shortplate (frozen)": 539.75 / 1000, "Chicken (frozen)": 217.50 / 1000,
    "Samgyupsal": 316.25 / 1000, "Daepae": 316.25 / 1000, "Moksal": 283.75 / 1000,
    "Yangyum Samgyupsal": 4 * 316.25 / 5.5 / 1000,        # 4 kg belly → 5.5 kg with sauce
    "Gochujang Samgyupsal": 6 * 283.75 / 8 / 1000,         # 6 kg shoulder → 8 kg with sauce
    "Woo Samgyupsal (beef)": 539.75 / 1000,
    "Yangyum Woo Samgyupsal (beef)": 8 * 539.75 / 12 / 1000,  # 8 kg beef → 12 kg with sauce
    "Chicken Poppers": 217.50 / 1000,
    "Rice (uncooked)": 1375 / 25000,                       # ~₱1,375 per 25 kg sack (YMOO, 2026 expenses)
}
# COST-1 (Dec 7): starting prices for bought items from JD's costing workbook, sheet "Ingredients highest cost"
# (Sept 2026 price where given, else Jan 2026). Only fills items with no price above; deliveries update the average.
JD_PRICE = {   # ₱ per base unit (g or pc)
    "Eggs": 260 / 30, "Potato Marble (raw)": 0.09, "Enoki Mushroom": 35, "White Onion": 0.12, "Carrots": 0.12, "Ginger": 0.15,
    "Peeled Garlic": 0.18, "Cabbage": 0.09, "Onion Leeks": 0.18, "Radish (fresh)": 0.08, "Lettuce (fresh)": 0.25,
    "Kimchi (bulk)": 800 / 10000, "Korean Fishcake (raw)": 0.135, "Dashida": 0.243, "Ssamjang": 1300 / 14000,
    "Soy Sauce": 1113 / 19000, "Vinegar": 986.5 / 19000, "Glass Noodles": 1600 / 14000, "Chili Paste (gochujang)": 1500 / 14000,
    "Sesame Oil": 670.2 / 3000, "Pear Juice": 104.2, "Melted Cheese": 0.251, "Cheese": 0.251, "White Sugar": 0.08225,
    "Apple Juice (1 L)": 103.5, "Cooking Oil": 2100 / 16000, "Rock Salt": 0.0275, "MSG": 0.2185, "Sprite 1.5 L": 65,
    "Royal 1.5 L": 65, "Coke 1.5 L": 65, "Chili Powder": 0.28, "Thick Chili Powder": 1350 / 14000, "Black Pepper": 0.562,
    "Mulyeot (corn syrup)": 0.153, "All-purpose Flour": 0.067, "Salt": 0.033, "Ketchup": 0.059, "Cornstarch": 0.0905,
    "Ground Meat": 0.28, "Pineapple Juice (1 L)": 239 / 2.9,   # JD lists the 2.9 L can at ₱239
    "Kimchi": 800 / 10000,   # served kimchi = bulk kimchi (₱800 per 10 kg)
}
for _k, _v in JD_PRICE.items():
    COST_PER_G.setdefault(_k, _v)

# Prep recipes (kitchen production). Batch standards from the Excel's SAUCES block.
RECIPES = [
    ("Yangyum Samgyupsal", 5500, [("Pork Belly (frozen)", 4000), ("Yangyum Meat Sauce", 1500)], "Standard batch: 4 kg belly + 1.5 kg yangyum sauce"),
    ("Yangyum Woo Samgyupsal (beef)", 12000, [("Beef Shortplate (frozen)", 8000), ("Yangyum Meat Sauce", 4000)], "Standard batch: 8 kg beef + 4 kg sauce"),
    ("Gochujang Samgyupsal", 8000, [("Pork Shoulder (frozen)", 6000), ("Gochujang Meat Sauce", 2000)], "Standard batch: 6 kg pork + 2 kg gochujang sauce"),
    ("Samgyupsal", 1000, [("Pork Belly (frozen)", 1000)], "Slice from frozen belly (weigh what comes out)"),
    ("Daepae", 1000, [("Pork Belly (frozen)", 1000)], "Thin-slice from frozen belly"),
    ("Moksal", 1000, [("Pork Shoulder (frozen)", 1000)], "Slice from frozen shoulder"),
    ("Woo Samgyupsal (beef)", 1000, [("Beef Shortplate (frozen)", 1000)], "Slice from frozen shortplate"),
    ("Chicken Poppers", 800, [("Chicken (frozen)", 600), ("Salt", 5), ("White Sugar", 20), ("Dashida", 10), ("All-purpose Flour", 90),
        ("Cornstarch", 40), ("Soy Sauce", 10), ("Ketchup", 15)], "JD's batch: cut, bread and fry"),
    # LETTUCE-1 (Dec 4): bought lettuce becomes the served side dish; weigh what comes out, the rest is prep trim
    ("Lettuce", 1000, [("Lettuce (fresh)", 1000)], "Wash and trim fresh lettuce (weigh what comes out)"),
    # RECIPE-2 (Dec 7): JD's batch recipes, sheet "Ingredients highest cost". Water isn't a stock item, so it isn't listed;
    # the batch weight includes it. 1.5 L soft drinks and juices are counted in bottles.
    ("Yangyum Meat Sauce", 32480, [("Soy Sauce", 7500), ("Peeled Garlic", 750), ("Ginger", 200), ("White Sugar", 6000),
        ("Mulyeot (corn syrup)", 500), ("Coke 1.5 L", 1), ("Pear Juice", 1), ("Apple Juice (1 L)", 0.5), ("Pineapple Juice (1 L)", 1.36),
        ("MSG", 150), ("Black Pepper", 20)], "JD's batch: plus 12.5 L water"),
    ("Gochujang Meat Sauce", 12650, [("Chili Paste (gochujang)", 7000), ("MSG", 150), ("Cooking Oil", 500), ("Royal 1.5 L", 1),
        ("White Sugar", 2500), ("Apple Juice (1 L)", 0.5), ("Peeled Garlic", 500)], "JD's batch"),
    ("Bulgogi Dip Sauce", 10150, [("Soy Sauce", 3500), ("White Sugar", 3500), ("Sprite 1.5 L", 0.833), ("Peeled Garlic", 450),
        ("Ginger", 250), ("MSG", 150), ("Black Pepper", 50)], "JD's batch: plus 1 L water"),
    ("Hot Dip Sauce", 16420, [("Chili Paste (gochujang)", 7000), ("White Sugar", 2000), ("Black Pepper", 50), ("MSG", 250),
        ("Peeled Garlic", 250), ("Thick Chili Powder", 500), ("Rock Salt", 125), ("Vinegar", 250)], "JD's batch: plus 6 L water"),
    ("Ssamjang Dip Sauce", 9700, [("Ssamjang", 7000), ("Royal 1.5 L", 1), ("White Sugar", 200)], "JD's batch: plus 1 L water"),
    ("Potato Marble", 3020, [("Potato Marble (raw)", 2000), ("Soy Sauce", 60), ("White Sugar", 200), ("Cooking Oil", 10)],
        "JD's batch: plus 750 ml water"),
    ("Fishcake", 1340, [("Korean Fishcake (raw)", 1000), ("Soy Sauce", 60), ("White Sugar", 40), ("Onion Leeks", 50),
        ("White Onion", 50), ("Cooking Oil", 40), ("Sesame Oil", 40)], "JD's batch: plus 60 ml water and dashida to taste"),
    ("Japchae", 915, [("Glass Noodles", 600), ("Soy Sauce", 20), ("Bulgogi Dip Sauce", 60), ("White Sugar", 40), ("Dashida", 10),
        ("MSG", 5), ("Sesame Oil", 20), ("Cooking Oil", 10)], "JD's batch: plus 150 ml water"),
    ("Meatballs", 2270, [("Ground Meat", 1000), ("Carrots", 300), ("White Onion", 200), ("Onion Leeks", 50), ("White Sugar", 50),
        ("Dashida", 20), ("Salt", 5), ("Black Pepper", 5), ("All-purpose Flour", 400), ("Eggs", 4)], "JD's batch"),
    ("Radish", 3500, [("Radish (fresh)", 2000), ("Vinegar", 450), ("White Sugar", 450), ("Rock Salt", 30)], "JD's batch: plus 900 ml water"),
    ("Steamed Egg", 2500, [("Eggs", 30), ("Salt", 30), ("All-purpose Flour", 45), ("White Sugar", 15), ("Dashida", 10)],
        "JD's 1 L pot recipe: plus 500 ml water"),
]
# Prepared items take the cost of their recipe (inputs ÷ batch weight) when no price is known
for _out, _qty, _ins, _n in RECIPES:
    if _out not in COST_PER_G and all(i in COST_PER_G for i, _ in _ins):
        COST_PER_G[_out] = sum(COST_PER_G[i] * q for i, q in _ins) / _qty

# Suppliers found in the 2026 expense sheets (contact details are not in the files).
# Contact details from the supplier's sticker at Taft (Kyla, Dec 12)
SUPPLIER_CONTACT = {
    "PJC Meat Trading": {"phones": ["0968-1108810", "0910-5020908", "02-8375-1189"],
                         "address": "Block 12, Lot 3-C, Marang Street, Golden Acres, Talon 5, Las Piñas City",
                         "messenger": "PJC Meat Trading - Las Piñas City (Facebook)"},
}
SUPPLIERS = [
    ("PJC Meat Trading", "Bank transfer", "Pork and beef deliveries (~every 2 weeks)"),
    ("T&G Frozen Products Trading", "Bank transfer", "Meat and chicken deliveries"),
    ("3KA Vegetable Store", "GCash", "Vegetable deliveries, paid per period"),
    ("Charles Mendoza", "GCash", "Eggs by the tray"),
    ("YMOO Consumer Goods Trading", "Cash / GCash", "Rice (Sakura, by sack), flour, cooking oil"),
    ("HFM Food Trading", "GCash / Bank", "Cheese (by the box)"),
    ("JK Essentials Corp", "Bank transfer", "Korean ingredients"),
    ("Kor Asian Enterprises Inc.", "GCash", "Pear juice"),
    ("Cash & Carry Supermarket", "GCash", "Groceries and condiments"),
    ("Fortunes Mart", "Cash", "Groceries, Pride powder, Zonrox, black pepper"),
    ("EcoBriqs", "GCash", "Charcoal (10–20 sacks)"),
    ("Aurea Ventures Inc. (Briquetas)", "GCash", "Eco charcoal briquettes"),
    ("Flame 1 Gas Corp", "Cash", "LPG 50 kg tanks"),
    ("JC Bene Stockwell Corp", "GCash", "Red iced tea powder (100 packs)"),
    ("Top Creamery", "GCash", "Vanilla ice cream powder"),
    ("First Divisoria Supplies Corp", "GCash / Cash", "Paper cups, ice cream cups and spoons, C201 clamshells, 390 cc paper bowls"),
    ("SKZ Plastic Corp", "GCash", "4- and 5-division bento boxes"),
    ("VC Crystals Water Station", "Cash", "Drinking water refill (gallons)"),
    ("Dot's Ice Delivery", "Cash", "Tube ice (by sack)"),
    ("Shopee", "GCash / Cash", "Online: gloves, tissue, chopsticks, cleaning supplies"),
]
DEFAULT_SUPPLIER = {
    "Pork Belly (frozen)": "PJC Meat Trading", "Pork Shoulder (frozen)": "PJC Meat Trading",
    "Beef Shortplate (frozen)": "PJC Meat Trading", "Chicken (frozen)": "T&G Frozen Products Trading",
    **{n: "3KA Vegetable Store" for n in ["Lettuce (fresh)", "White Onion", "Peeled Garlic", "Ginger", "Cabbage", "Carrots",
                                           "Onion Leeks", "Potato Marble (raw)", "Radish (fresh)", "Enoki Mushroom"]},
    "Eggs": "Charles Mendoza", "Rice (uncooked)": "YMOO Consumer Goods Trading", "Cooking Oil": "YMOO Consumer Goods Trading",
    "Frying Powder": "YMOO Consumer Goods Trading", "Melted Cheese": "HFM Food Trading", "Pear Juice": "Kor Asian Enterprises Inc.",
    **{n: "JK Essentials Corp" for n in ["Rock Salt", "Mulyeot (corn syrup)", "Dashida", "Chili Powder", "Thick Chili Powder",
                                          "Chili Paste (gochujang)", "Ssamjang", "Kimchi (bulk)", "Glass Noodles", "Korean Fishcake (raw)",
                                          "Cooking Alcohol"]},
    **{n: "Cash & Carry Supermarket" for n in ["Soy Sauce", "Vinegar", "White Sugar", "Seasoning Salt", "Sesame Oil", "MSG", "Butter"]},
    "Black Pepper": "Fortunes Mart", "Iced Tea Powder": "JC Bene Stockwell Corp", "Ice Cream Powder": "Top Creamery",
    "Premium Charcoal": "EcoBriqs", "LPG (50 kg tank)": "Flame 1 Gas Corp", "Tube Ice": "Dot's Ice Delivery",
    "Drinking Water (gallon)": "VC Crystals Water Station", "Zonrox (bleach)": "Fortunes Mart",
    "4 Division Bento": "SKZ Plastic Corp", "5 Division Solo": "SKZ Plastic Corp", "Meat Box (C201 clamshell)": "First Divisoria Supplies Corp",
    "390 cc Paper Bowl": "First Divisoria Supplies Corp", "Ice Cream Cup": "First Divisoria Supplies Corp",
    "Ice Cream Spoon": "First Divisoria Supplies Corp", "Wooden Chopstick": "Shopee", "Plastic Gloves": "Shopee", "Vinyl Gloves": "Shopee", "Blue Gloves": "Shopee", "Black Gloves": "Shopee",
}
LAST_PRICE = {  # ₱ per kg on the last delivery in the file (Oct 30)
    "Pork Belly (frozen)": 295, "Pork Shoulder (frozen)": 280, "Beef Shortplate (frozen)": 525, "Chicken (frozen)": 200,
}


def num(v):
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def norm(s):
    return re.sub(r"\s+", " ", str(s or "").strip().upper())


def parse_inventory_sheet(ws):
    """→ {(section, NAME): (unit, opening, new, closing, usage)} in sheet order.
    Columns are found by their headings in each section's header row (OPENING, NEW…, CLOSING, DAILY USAGE), because
    newer sheets add columns such as "(+) DISPATCH" between NEW and CLOSING (Dec 12)."""
    out, section, title, seen = {}, None, None, Counter()
    col = {"opening": 2, "new": 3, "closing": 4, "usage": 5}
    for row in ws.iter_rows(values_only=True):
        row = list(row) + [None] * 10
        a, c = norm(row[0]), norm(row[2])
        if c == "OPENING":
            base = a or title
            seen[base] += 1
            section = base if seen[base] == 1 else f"{base}#{seen[base]}"
            heads = [norm(v) for v in row]
            col = {"opening": 2,
                   "new": next((i for i, h in enumerate(heads) if h.startswith("NEW")), 3),
                   "closing": next((i for i, h in enumerate(heads) if h == "CLOSING"), 4),
                   "usage": next((i for i, h in enumerate(heads) if "USAGE" in h), 5)}
            continue
        if a and all(v is None for v in row[1:8]):
            title = a
            continue
        if section and a:
            out[(section, a)] = (norm(row[1]), num(row[col["opening"]]), num(row[col["new"]]), num(row[col["closing"]]), num(row[col["usage"]]))
    return out


inv_wb = openpyxl.load_workbook(INV, data_only=True, read_only=True)
daily = [ws for ws in inv_wb.worksheets if ws.title not in ("Inventory Guide", "Sheet4", "INVENTORY SHEET")]
latest_ws = daily[0]                      # sheets run newest → oldest
latest = parse_inventory_sheet(latest_ws)
# the opening stock is dated by the count sheet's name, e.g. "DEC 12" → 2026-12-12 (Oct 29 before go-live)
_m = re.match(r"([A-Z]{3})[A-Z]*\s+(\d{1,2})", latest_ws.title.strip().upper())
COUNT_DATE = (dt.date(YEAR, ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"].index(_m.group(1)) + 1, int(_m.group(2))).isoformat()
              if _m and _m.group(1) in ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"] else "2026-10-29")
recent = [parse_inventory_sheet(ws) for ws in daily[:30]]
report.append(f"Inventory: latest count sheet **{latest_ws.title.strip()}**; usage averaged over the {len(recent)} most recent count days.")

# supplies: every row of the three supply sections becomes an item
items = list(ITEMS)
known = {(s, n) for s, n, *_ in ITEMS}
for (section, name), (unit, *_rest) in latest.items():
    if section in SUPPLY_SECTIONS and (section, name) not in known:
        cat, u = SUPPLY_SECTIONS[section]
        u = SUPPLY_UNITS.get(name, PACK if unit == "PACK" else u)
        sys_name = SUPPLY_RENAME.get(name) or name.title().replace("Xxl", "XXL").replace("70%", "70%")
        items.append((section, name, sys_name, cat, "supply", u, {}))
        known.add((section, name))

missing = [f"{s} / {n}" for s, n, *_ in ITEMS if (s, n) not in latest]
unmapped = [f"{s} / {n}" for (s, n) in latest if (s, n) not in known]
if missing:
    report.append("Excel rows expected but not found: " + ", ".join(missing))
if unmapped:
    report.append("Excel rows not loaded (no matching item): " + ", ".join(unmapped))

TEN_KG = {"Pork Belly (frozen)", "Pork Shoulder (frozen)", "Beef Shortplate (frozen)", "Chicken (frozen)", "Cabbage",
          "Potato Marble (raw)", "Cooking Oil", "Korean Fishcake (raw)", "Melted Cheese", "Rice (uncooked)", "Frying Powder",
          "Chili Paste (gochujang)", "Ssamjang", "Kimchi (bulk)", "Glass Noodles"}
TWO_KG = {"Cooking Alcohol", "Thick Chili Powder"}

cat_order = []
item_rows, opening_rows, no_cost = [], [], []
refresh_rows = []   # TEST-DATA-1: every counted item, zeros included, for taft_stock_refresh.sql
# GKB_STOCK_COLUMN=opening reads the sheet's OPENING column (use it when the day's closing count isn't finished yet)
STOCK_COL = os.environ.get("GKB_STOCK_COLUMN", "closing")
for sort, (section, xname, name, cat, stage, unit, flags) in enumerate(items, 1):
    if cat not in cat_order:
        cat_order.append(cat)
    usage = [r[(section, xname)][4] for r in recent if (section, xname) in r and r[(section, xname)][4] is not None]
    usage = [u for u in usage if u >= 0]
    avg = sum(usage) / len(usage) if usage else 0
    base, cu, factor = unit
    # Suggested levels: reorder when ~3 days of stock are left, top up to ~7 days. Prepared food is made daily: no levels.
    reorder = par = 0
    if stage in ("raw", "resale", "supply") and avg > 0:
        reorder, par = round(avg * 3), round(avg * 7)
    # F2 (Kyla, Nov 30): 10 kg alert on the big bought items; 2 kg on cooking alcohol and thick chili powder;
    # 5 pcs on piece items; chopsticks stay in packs (a pack is one pair), alert at 50 packs.
    if name in TEN_KG:
        reorder = 10000
    elif name in TWO_KG:
        reorder = 2000
    elif base == "pc" and stage in ("raw", "resale", "supply"):
        reorder = 50 if name == "Wooden Chopstick" else max(reorder, 5)
    if par and par < reorder:
        par = 0   # suggested order then uses 2 × alert level
    item_rows.append({"name": name, "category": cat, "stage": stage, "base": base, "unit": cu, "factor": factor,
                      "gpp": GPP.get(name, flags.get("gpp")), "refill": flags.get("refill", False), "meat": flags.get("meat", False), "set_choice": flags.get("set_choice", True),
                      "watch": flags.get("watch", False), "expiry": flags.get("expiry", False), "shelf": flags.get("shelf"),
                      "near": flags.get("near", 1), "station": flags.get("station", "dispatch"), "sort": sort, "plate": flags.get("plate"),
                      "reorder": reorder, "par": par, "supplier": DEFAULT_SUPPLIER.get(name), "excel": f"{section.split('#')[0]} / {xname}",
                      "avg_daily": round(avg, 1)})
    rec = latest.get((section, xname))
    if rec:
        _u, opening, new, closing, _use = rec
        qty = opening if STOCK_COL == "opening" else (closing if closing is not None else opening)   # supply rows often only fill "opening"
        refresh_rows.append({"name": name, "qty": qty if qty and qty > 0 else 0, "cost": round(COST_PER_G[name], 6) if COST_PER_G.get(name) else None,
                             "shelf": flags.get("shelf") if flags.get("expiry") else None})
        if qty and qty > 0:
            cost = COST_PER_G.get(name)
            opening_rows.append({"name": name, "qty": qty, "cost": round(cost, 6) if cost else None,
                                 "shelf": flags.get("shelf") if flags.get("expiry") else None})
            if cost is None and stage != "supply":
                no_cost.append(name)

# ───────────────────────── Menu (from the POS sales sheet header) ─────────────────────────
MENU = [
    {"name": "Unlimited Korean Grill", "sort": 1, "items": [
        {"name": "Unlimited Korean Grill", "type": "unli_package", "price": 649, "solo": 749, "sort": 1,
         "meats": ["Samgyupsal", "Daepae", "Moksal", "Yangyum Samgyupsal", "Gochujang Samgyupsal",
                   "Woo Samgyupsal (beef)", "Yangyum Woo Samgyupsal (beef)", "Enoki"],
         # First serving = ONE tray per table, whatever the headcount (Kyla, Dec 7): one plate of each of the 8 meats,
         # 11 sides and one 3-dip plate, at the weighed plate averages (GPP) → 1,227.2 g per table. Rice is served by
         # headcount but isn't weighed, so it isn't deducted. "Plain Beef" = Woo Samgyupsal (beef).
         "first_serving_basis": "per_table",
         "first_serving": [(n, GPP[n]) for n in [
             "Gochujang Samgyupsal", "Yangyum Samgyupsal", "Yangyum Woo Samgyupsal (beef)",
             "Samgyupsal", "Daepae", "Enoki", "Moksal", "Woo Samgyupsal (beef)",
             "Kimchi", "Potato Marble", "Chicken Poppers", "Japchae", "Korean Salad", "Onion Leeks", "Meatballs",
             "Radish", "Lettuce", "Cheese", "Fishcake",
             "Ssamjang Dip Sauce", "Bulgogi Dip Sauce", "Hot Dip Sauce"]]
                          # FS-2 (Dec 7): the kitchen sends one Steamed Egg per table (50 g off stock) and one Kimchi Soup (ticket only)
                          + [("Steamed Egg", 50)],
         "first_serving_tickets": [{"label": "Kimchi Soup", "station": "kitchen", "qty": 1}]}]},
    # One button per meat, as in Taft's Loyverse (Dec 7); each takes 150 g of its own meat off stock.
    {"name": "Sets", "sort": 2, "items": [
        *[{"name": f"{set_name} – {label}", "type": "set_meal", "price": price, "kitchen": True, "sort": base + i,
           # SET-2 (Dec 7): 150 g of the meat plus the set's sides from JD's Bento/Solo sheet, one plate each at the weighed averages;
           # rice and kimchi soup aren't deducted, the Ssamjang cup is one dip share
           "deducts_list": [[meat, 150]] + [[n, GPP[n]] for n in sides]}
          for set_name, price, base, sides in [
              ("Solo Set", 350, 1, ["Kimchi", "Fishcake", "Meatballs", "Lettuce", "Steamed Egg", "Onion Leeks", "Japchae", "Ssamjang Dip Sauce"]),
              ("Bento Set", 270, 11, ["Kimchi", "Fishcake", "Meatballs", "Lettuce", "Ssamjang Dip Sauce"])]
          for i, (label, meat) in enumerate([("Samgyupsal", "Samgyupsal"), ("Woo Samgyupsal", "Woo Samgyupsal (beef)"),
                                             ("Yangyum Samgyupsal", "Yangyum Samgyupsal"), ("Yangyum Woo", "Yangyum Woo Samgyupsal (beef)")])],
        # older single buttons: kept (switched off below) so imported history still names them
        {"name": "Solo Set (150 g meat)", "type": "set_meal", "price": 350, "choice": 150, "kitchen": True, "sort": 98},
        {"name": "Bento Set (150 g meat)", "type": "set_meal", "price": 270, "choice": 150, "kitchen": True, "sort": 99}]},
    {"name": "Additional Orders", "sort": 3, "items": [
        {"name": "1 kg Kimchi", "type": "add_on", "price": 200, "kitchen": True, "station": "dispatch", "deducts": ["Kimchi (bulk)", 1000], "sort": 1},
        {"name": "Additional meat 100 g", "type": "add_on", "price": 100, "choice": 100, "kitchen": True, "station": "dispatch", "sort": 2},
        {"name": "Rice", "type": "add_on", "price": 40, "kitchen": True, "station": "dispatch", "sort": 8},
        {"name": "Raw meat take-out 500 g", "type": "raw_meat_takeout", "price": 350, "choice": 500, "kitchen": True, "station": "dispatch", "sort": 9},
        # replaced by "Additional meat 100 g" (Dec 7); switched off below, kept for imported history
        {"name": "500 g Meat", "type": "add_on", "price": 300, "choice": 500, "kitchen": True, "station": "dispatch", "sort": 99},
        {"name": "Steamed Egg", "type": "add_on", "price": 60, "kitchen": True, "station": "kitchen", "deducts": ["Steamed Egg", 50], "sort": 3},
        {"name": "Extra Cheese", "type": "add_on", "price": 50, "kitchen": True, "station": "dispatch", "deducts": ["Cheese", 50], "sort": 4},
        {"name": "Ice Cream", "type": "add_on", "price": 20, "kitchen": True, "station": "dispatch", "deducts": ["Ice Cream Cup", 1], "sort": 5},
        {"name": "Free ice cream (on billing out)", "type": "add_on", "price": 0, "kitchen": True, "station": "dispatch", "deducts": ["Ice Cream Cup", 1], "sort": 6},
        {"name": "Staff Rice", "type": "add_on", "price": 10, "sort": 7}]},
    # EXTRA: the cashier types the price when ordering (Dec 7); each takes one plate off stock
    {"name": "Extra", "sort": 4, "items": [
        {"name": label, "type": "add_on", "price": 0, "open": True, "kitchen": True, "station": "dispatch",
         "deducts": [item, GPP[item]], "sort": i}
        for i, (label, item) in enumerate([("Bulgogi Sauce", "Bulgogi Dip Sauce"), ("Cheese", "Cheese"), ("Enoki", "Enoki"),
                                           ("Hot Dip", "Hot Dip Sauce"), ("Korean Leeks", "Onion Leeks"), ("Meatballs", "Meatballs"),
                                           ("Potato Marbles", "Potato Marble"), ("Radish", "Radish"), ("Ssamjang Sauce", "Ssamjang Dip Sauce")], 1)]},
    {"name": "Drinks", "sort": 5, "items": [
        *[{"name": n.replace(" (can)", ""), "type": "drink", "price": 60, "kitchen": True, "station": "dispatch", "deducts": [n, 1], "sort": i}
          for i, n in enumerate(["Coke (can)", "Coke Zero (can)", "Sprite (can)", "Royal (can)", "7 Up (can)", "Mountain Dew (can)",
                                 "Pepsi Blue (can)", "Pepsi Zero (can)", "Mug Root Beer (can)", "Pineapple Juice (can)"], 1)],
        {"name": "Bottled Water", "type": "drink", "price": 25, "kitchen": True, "station": "dispatch", "deducts": ["Bottled Water", 1], "sort": 20},
        {"name": "Iced Tea", "type": "drink", "price": 100, "kitchen": True, "station": "dispatch", "sort": 21},
        # the old single button: kept (switched off below) so imported history and older bills still name it
        {"name": "Soft drinks", "type": "drink", "price": 60, "station": "dispatch", "sort": 99}]},
    {"name": "Fees", "sort": 6, "items": [
        {"name": "Leftover fee", "type": "fee", "price": 200, "sort": 1},
        {"name": "Overtime fee (past 2 hours)", "type": "fee", "price": 200, "sort": 2},
        {"name": "Take-out container", "type": "fee", "price": 15, "sort": 3},
        {"name": "Damaged pot fee", "type": "fee", "price": 0, "open": True, "sort": 4}]},
]
# The old single "Soft drinks" button is switched off (each can is its own button now); history still uses it.
RETIRE_MENU = ["Soft drinks", "Solo Set (150 g meat)", "Bento Set (150 g meat)", "500 g Meat"]
RETIRE_ITEMS = ["Soft drinks", "Ice cream", "Pork Belly (Taft)"]   # stock items replaced by the real list

DISCOUNTS = [  # in Taft's POS today, not in the earlier list
    {"name": "Employee / Birthday 30%", "kind": "percent", "value": 0.30, "pin": False, "sort": 9,
     "conditions": "As used in Taft's sales sheet today; confirm whether it stays now that the birthday promo has its own rules"},
    {"name": "Manager discount 10%", "kind": "percent", "value": 0.10, "pin": True, "sort": 10,
     "conditions": "Needs a manager PIN"},
    # Group discount (Dec 7): the cashier turns it on at bill-out; guests with another discount (Senior/PWD, kids…) don't count
    {"name": "Group 4–5 guests 5%", "kind": "percent", "value": 0.05, "pin": False, "sort": 11, "group_min_pax": 4,
     "conditions": "4–5 guests without another discount; Unlimited only"},
    {"name": "Group 6–9 guests 7%", "kind": "percent", "value": 0.07, "pin": False, "sort": 12, "group_min_pax": 6,
     "conditions": "6–9 guests without another discount; Unlimited only"},
    {"name": "Group 10+ guests 10%", "kind": "percent", "value": 0.10, "pin": False, "sort": 13, "group_min_pax": 10,
     "conditions": "10 or more guests without another discount; Unlimited only"},
]

STAFF = [  # Taft team confirmed earlier (SPEC §15.5); the Excel files have no staff list
    ("Jessie Dayawon", ["kitchen"]), ("Robinson Perez", ["server", "dispatch"]), ("Norjay Magboo", ["kitchen"]),
    ("Mary Rose Guevarra", ["dispatch"]), ("Annalyn Roxas", ["cashier"]), ("Jenny", ["server"]), ("Loubert Buensalido", ["server"]),
    ("Zion", ["manager", "admin"]),   # manager + admin like JD; not timed (Dec 5)
]

setup = {
    "branch": {"code": "TAFT", "name": "Golden Korean BBQ — Taft", "brand": "Golden Korean BBQ",
               "address": "D'Student's Place, Taft Avenue, Malate, 1004 Metro Manila", "phone": "0976 136 2941",
               "open": "11:00", "close": "23:00",
               "settings": {"closing_time": "23:00", "unli_to": "23:00", "last_unli_seating_time": "21:30", "closed_weekdays": [0],
                            "sc_pwd_discount_rate": 0.2857},   # DISC-3: as on Taft's discount sheet (649 → 463.58)
               # T1–T14, T17, T18 seat up to 4; T15, T16, T19, T20 seat 6 (Kyla, Dec 7)
               "tables": [{"seats": 4, "count": 14}, {"seats": 6, "count": 2}, {"seats": 4, "count": 2}, {"seats": 6, "count": 2}]},
    "categories": cat_order, "items": item_rows, "retire_items": RETIRE_ITEMS,
    "suppliers": [{"name": n, "terms": t, "notes": w + ("." if n in SUPPLIER_CONTACT else ". Contact person and number to be added."),
                   **SUPPLIER_CONTACT.get(n, {})} for n, t, w in SUPPLIERS],
    "last_price": [{"item": k, "per_g": v / 1000, "supplier": DEFAULT_SUPPLIER[k]} for k, v in LAST_PRICE.items()],
    "recipes": [{"output": o, "qty": q, "inputs": [{"item": i, "qty": x} for i, x in ins], "notes": n} for o, q, ins, n in RECIPES],
    "menu": MENU, "retire_menu": RETIRE_MENU, "discounts": DISCOUNTS,
    "replace_levels": os.environ.get("GKB_REPLACE_LEVELS") == "1",
    "staff": [{"name": n, "roles": r} for n, r in STAFF],
}

# ───────────────────────── Sales history ─────────────────────────
MONTHS = {m: i for i, m in enumerate(["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"], 1)}
# sheet column label → (menu item, discount type, full price for the discount; None = sheet price is the full price)
PAX_COLS = {
    "REGULAR": ("Unlimited Korean Grill", "Regular", None),
    "KIDS 50%": ("Unlimited Korean Grill", "Kids 3 ft to under 4 ft", 649),
    "REGULAR SENIOR/PWD": ("Unlimited Korean Grill", "Senior Citizen", 649),
    "ATHELETE 20%": ("Unlimited Korean Grill", "Athlete", 649),
    "SOLO DINER": ("Unlimited Korean Grill", "Regular", None),
    "SOLO SENIOR/PWD": ("Unlimited Korean Grill", "Senior Citizen", 749),
    "EMPLOYEE / BDAY 30%": ("Unlimited Korean Grill", "Employee / Birthday 30%", 649),
    "MANAGER DISC10%": ("Unlimited Korean Grill", "Manager discount 10%", 649),
}
ADDON_COLS = {
    "DRINKS": ("Soft drinks", None, None), "ICE CREAM": ("Ice Cream", None, None), "STEAM EGG": ("Steamed Egg", None, None),
    "STAFF RICE": ("Staff Rice", None, None), "CHEESE": ("Extra Cheese", None, None), "ICE TEA": ("Iced Tea", None, None),
    "WATER BOTTLE": ("Bottled Water", None, None), "KIMCHI 1KG": ("1 kg Kimchi", None, None),
    "SOLO SET": ("Solo Set (150 g meat)", None, None), "SOLO SET PWD/SC": ("Solo Set (150 g meat)", "Senior Citizen", 350),
    "BENTO": ("Bento Set (150 g meat)", None, None), "BENTO PWD": ("Bento Set (150 g meat)", "Senior Citizen", 270),
    "LEFTOVER": ("Leftover fee", None, None), "TAKEOUT": ("Take-out container", None, None), "RAW MEAT": ("500 g Meat", None, None),
}
# Labels a few days used instead of the usual ones (kids and birthday-month shared one 50% column some days).
for alias in ("KIDS 50% / BMONTH 50%", "KIDS 50% / BMONTH", "KIDS/BDAY 50%", "BDAY/KIDS 50%", "KIDS/BDAY3+1 50%"):
    PAX_COLS[alias] = PAX_COLS["KIDS 50%"]
PAX_COLS["BDAY FREE"] = ("Unlimited Korean Grill", "Birthday free (7+ full-paying adults)", 649)
ADDON_COLS["BENTO PWD/SC"] = ADDON_COLS["BENTO PWD"]
ADDON_COLS["STEAMED EGG"] = ADDON_COLS["STEAM EGG"]
ADDON_COLS["RAW MEAT 30%"] = ("500 g Meat", "Employee / Birthday 30%", 350)
FREE_OK = {"BDAY FREE"}
SUMMARY_METHODS ={"GCASH": "gcash", "PAYMAYA": "maya", "CREDIT CARD": "card"}


def sheet_date(title):
    t = norm(title).replace("O", "0") if re.fullmatch(r"[A-Z]+ \d+O", norm(title)) else norm(title)
    m = re.match(r"([A-Z]+)\s*(\d+)", t)
    return dt.date(YEAR, MONTHS[m.group(1)[:3]], int(m.group(2))) if m else None


def subset_for(target_cents, rows, used):
    """Pick bills (by index) whose amounts add up to the day's non-cash total for one method."""
    cands = [(i, round(r["cash_in"] * 100)) for i, r in enumerate(rows) if i not in used and r["cash_in"] > 0]
    reach = {0: []}
    for i, c in cands:
        for s, pick in list(reach.items()):
            t = s + c
            if t <= target_cents and t not in reach:
                reach[t] = pick + [i]
        if target_cents in reach:
            return reach[target_cents]
    for tol in (1, 2, 100):   # rounding in the sheet
        for t in (target_cents - tol, target_cents + tol):
            if t in reach:
                return reach[t]
    return None


sales_wb = openpyxl.load_workbook(SALES, data_only=True, read_only=True)
days, mismatches, pay_unmatched = [], [], []
skipped_cols = Counter()
for ws in sales_wb.worksheets:
    if "EXPENSES" in ws.title or ws.title in ("Copy of 3", "DUPLICATE"):
        continue
    d = sheet_date(ws.title)
    if not d or d < dt.date(YEAR, 5, 1):
        continue
    rows = [list(r) + [None] * 30 for r in ws.iter_rows(values_only=True)]
    h4, h5, h6 = rows[3], rows[4], rows[5]
    cols = {}
    for c in range(5, 28):
        label = norm(h5[c]) or norm(h4[c])
        price = num(h6[c])
        if label in ("ADD ONS",):
            label = norm(h5[c])
        if label in PAX_COLS or label in ADDON_COLS:
            if label in FREE_OK and (price is None or price == 0):
                price = 0.0
            elif price is None or price <= 0:
                skipped_cols[f"{label} (price {h6[c]})"] += 1
                continue
            cols[c] = (label, price)
        elif label:
            skipped_cols[label] += 1
    bills = []
    for r in rows[6:]:
        if norm(r[3]) == "" and norm(r[0]) == "" and norm(r[1]) == "" and not any(num(r[c]) for c in cols):
            if bills and norm(r[2]) == "":
                break
            continue
        if norm(r[0]) in ("", ) and r[1] is None and num(r[2]) is None and num(r[3]):   # the day-total row
            break
        cash_in = num(r[3]) or 0
        lines = []
        for c, (label, price) in cols.items():
            q = num(r[c])
            if q and q > 0:
                menu, disc, full = PAX_COLS.get(label) or ADDON_COLS[label]
                lines.append({"menu": menu, "disc": disc, "qty": q, "price": price, "full": full or price})
        if not lines and cash_in <= 0:
            continue
        expected = round(sum(l["qty"] * l["price"] for l in lines), 2)
        t = r[0]
        at = t.strftime("%H:%M") if isinstance(t, (dt.time, dt.datetime)) and t.strftime("%H:%M") != "00:00" else None
        bill = {"table": str(int(num(r[1]))) if num(r[1]) else None, "pax": int(num(r[4]) or 0), "cash_in": cash_in or expected,
                "time": at, "lines": lines, "method": "cash"}
        if cash_in and abs(expected - cash_in) > 1:
            mismatches.append((d, bill["table"], cash_in, expected))
        bills.append(bill)
    if not bills:
        continue
    # payment methods from the day's summary block (cash / gcash / paymaya / card totals)
    totals = {}
    for i, r in enumerate(rows):
        if norm(r[4]) == "CASH" and norm(r[6]) == "GCASH":
            for r2 in rows[i + 1:i + 30]:
                if norm(r2[3]) == "" and num(r2[5]) is not None and num(r2[7]) is not None:
                    totals = {"gcash": num(r2[7]) or 0, "maya": num(r2[9]) or 0, "card": num(r2[11]) or 0}
                    break
            break
    used = set()
    for method, amt in totals.items():
        if amt and amt > 0:
            pick = subset_for(round(amt * 100), bills, used)
            if pick is None:
                pay_unmatched.append((d, method, amt))
                continue
            for i in pick:
                bills[i]["method"] = method
                used.add(i)
    days.append({"date": d.isoformat(), "bills": bills})

days.sort(key=lambda x: x["date"])
n_bills = sum(len(x["bills"]) for x in days)
total = sum(b["cash_in"] for x in days for b in x["bills"])
report.append(f"Sales history: {len(days)} days ({days[0]['date']} → {days[-1]['date']}), {n_bills} bills, ₱{total:,.2f} in total.")

# ───────────────────────── Write SQL ─────────────────────────
def dollar(s):
    return "$json$" + json.dumps(s, ensure_ascii=False) + "$json$::jsonb"


TEMPLATE_DIR = Path(__file__).parent
(OUT / "taft_setup.sql").write_text(
    (TEMPLATE_DIR / "setup.sql").read_text().replace(":DATA", dollar(setup)), encoding="utf-8")
(OUT / "taft_opening_stock.sql").write_text(
    (TEMPLATE_DIR / "opening_stock.sql").read_text()
    .replace(":DATA", dollar({"as_of": COUNT_DATE, "lines": opening_rows})), encoding="utf-8")
_as_of = sheet_date(latest_ws.title)
(OUT / "taft_stock_refresh.sql").write_text(
    (TEMPLATE_DIR / "stock_refresh.sql").read_text()
    .replace(":DATA", dollar({"as_of": _as_of.isoformat() if _as_of else latest_ws.title.strip(), "column": STOCK_COL,
                              "sheet": latest_ws.title.strip(), "lines": refresh_rows})), encoding="utf-8")
# COST-1, TEST only: give stock already on TEST a cost where it has none (PROD gets costs with its opening count)
(OUT / "taft_cost_backfill.sql").write_text(
    (TEMPLATE_DIR / "cost_backfill.sql").read_text()
    .replace(":DATA", dollar({"lines": [{"name": k, "cost": round(v, 6)} for k, v in sorted(COST_PER_G.items())]})), encoding="utf-8")
(OUT / "taft_sales_history.sql").write_text(
    (TEMPLATE_DIR / "sales_history.sql").read_text().replace(":DATA", dollar({"days": days})), encoding="utf-8")

# report
lines = ["# Taft import report", "", *[f"- {r}" for r in report], ""]
lines += ["## Items needing a cost", "", "These have stock but no buying price in the files, so food cost leaves them out until a delivery is recorded:", "",
          ", ".join(no_cost), ""]
lines += ["## Suggested reorder levels (3 days of average use) and par (7 days)", "", "| Item | Avg use / day | Reorder at | Par |", "|---|---|---|---|"]
for it in item_rows:
    if it["reorder"]:
        u = it["base"]
        lines.append(f"| {it['name']} | {it['avg_daily']:g} {u} | {it['reorder']:g} {u} | {it['par']:g} {u} |")
lines += ["", "## Bills where cash in ≠ items × prices in the sheet", "",
          f"{len(mismatches)} bills. The system keeps the cash-in amount as the bill total.", "", "| Date | Table | Cash in | Items × prices |", "|---|---|---|---|"]
lines += [f"| {d} | {t or '—'} | {c:,.2f} | {e:,.2f} |" for d, t, c, e in mismatches]
lines += ["", "## Days where GCash/Maya/card totals couldn't be matched to bills", "", "Those bills stay as cash.", ""]
lines += [f"- {d}: {m} ₱{a:,.2f}" for d, m, a in pay_unmatched] or ["- none"]
lines += ["", "## Sheet columns not loaded", ""] + [f"- {k}: {v} days" for k, v in skipped_cols.most_common()]
(OUT / "import_report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
print("\n".join(report))
print(f"items={len(item_rows)} opening_lines={len(opening_rows)} refresh_lines={len(refresh_rows)} stock_column={STOCK_COL} no_cost={len(no_cost)} mismatches={len(mismatches)} unmatched_pay={len(pay_unmatched)}")
print("skipped:", dict(skipped_cols))
