"""The company's twelve Verticals and how Salesforce Industry values map onto them (decision 2026-11-23).

Only these twelve Vertical values exist. Used by:
  * scripts/import_salesforce.py: an account's Industry becomes one of the twelve (or no vertical);
  * scripts/remap_verticals.py: moves an existing database's imported verticals onto the twelve.
db/seed_deployment.sql seeds the same twelve (codes and names must match this list).

Grouping choices worth knowing: Technology, software and media are grouped with Telecom (the usual "telecom,
media & technology" sector); Education and not-for-profit with Public services; Construction and engineering
with Industrial & manufacturing; food & beverage and consumer goods with Retail. Industries with no sensible
home (Other, consulting, staffing, legal, real estate, ...) map to None: the account and its leads / opportunities get no
vertical rather than a wrong one. An Industry missing from INDUSTRY_TO_VERTICAL also gets none (and the import
reports it), so new Salesforce values are noticed instead of guessed.
"""

# (code, name), in display order.
VERTICALS: list[tuple[str, str]] = [
    ("AUTOMOTIVE", "Automotive"),
    ("BFS", "Banking & financial services"),
    ("ENERGY", "Energy"),
    ("HEALTHCARE", "Healthcare"),
    ("INDUSTRIAL_MFG", "Industrial & manufacturing"),
    ("LIFE_SCIENCE", "Life science"),
    ("LOGISTICS", "Logistics & supply chain"),
    ("PUBLIC_SERVICES", "Public services"),
    ("RETAIL", "Retail"),
    ("TELECOM", "Telecom"),
    ("TRAVEL_HOSPITALITY", "Travel & hospitality"),
    ("UTILITIES", "Utilities"),
]

_GROUPS: dict[str | None, list[str]] = {
    "AUTOMOTIVE": ["Motor Vehicle Dealers", "Motor Vehicle Parts", "Motor Vehicles"],
    "BFS": [
        "Banking", "BFSI", "Finance", "Finance General", "Insurance", "Investment Banking", "Private Equity",
        "Credit Cards & Transaction Processing", "Debt Collection", "Accounting",
    ],
    "ENERGY": ["Energy", "Energy & Utility", "OIL & GAS", "Petrochemicals", "Gases", "Mining"],
    "HEALTHCARE": [
        "Healthcare", "Healthcare General", "Healthcare Software", "Hospitals & Clinics",
        "Hospitals & Physicians Clinics", "Medical Testing & Clinical Laboratories",
        "Emergency Medical Transportation & Services",
    ],
    "INDUSTRIAL_MFG": [
        "?Manufacturing", "Manufacturing", "Manufacturing General", "Chemicals", "Construction", "Engineering",
        "Engineering Software", "Machinery", "Electronics", "Electronic Components",
        "Semiconductor & Semiconductor Equipment", "Computer Equipment & Peripherals",
        "Personal Computers & Peripherals", "Metals & Minerals", "Plastic, Packaging & Containers",
        "Plumbing & HVAC Equipment", "Power Conversion & Protection Equipment", "Pulp & Paper",
        "Lumber, Wood Production & Timber Operations", "Glass & Clay",
        "Miscellaneous Building Materials (Flooring, Cabinets, etc.)", "Hand, Power and Lawn-care Tools",
        "Test & Measurement Equipment", "Agriculture", "Crops", "Furniture",
    ],
    "LIFE_SCIENCE": [
        "Biotechnology", "Drug Manufacturing & Research", "Pharmaceuticals", "Medical Devices & Equipment",
        "Health & Nutrition Products",
    ],
    "LOGISTICS": [
        "Freight & Logistics Services", "logistic", "Shipping", "Marine Shipping & Transportation",
        "Trucking, Moving & Storage", "Transportation", "Transportation General", "Rail, Bus & Taxi",
    ],
    "PUBLIC_SERVICES": [
        "Government", "Public Sector", "Public Safety", "Education", "Higher Education/Universities", "K-12",
        "Training", "Not For Profit", "Membership Organizations", "Organizations General",
        "Religious Organizations", "Cultural General",
    ],
    "RETAIL": [
        "Retail", "Retail General", "Grocery Retail", "Department Stores, Shopping Centers & Superstores",
        "Drug Stores & Pharmacies", "Consumer Electronics & Computers Retail", "Consumer Electronics",
        "Consumer Goods", "Consumer Services", "Consumer Services General",
        "Cosmetics, Beauty Supply & Personal Care Products", "Jewelry & Watch Retail",
        "Home Improvement & Hardware Retail", "Office Products Retail & Distribution",
        "Gas Stations, Convenience & Liquor Stores", "Flowers, Gifts & Specialty Stores", "Apparel",
        "Household Goods", "Pet Products", "Vitamins, Supplements & Health Stores", "Food & Beverage",
        "Food & Beverages", "Hair Salons", "Laundry & Dry Cleaning Services", "Fitness & Dance Facilities",
        "Other Rental Stores (Furniture, A/V, Construction & Industrial Equipment)",
    ],
    "TELECOM": [
        "Telecom", "Telecommunications", "Communications", "Technology", "Software",
        "Content & Collaboration Software", "Network Security Hardware & Software", "Security software",
        "Search Engines & Internet Portals", "Information & Document Management",
        "Information Collection & Delivery", "Software & Technical Consulting", "Media", "Media & Entertainment",
        "Entertainment", "Newspapers & News Services", "Publishing", "Radio Stations",
        "Film/Video Production & Services", "Multimedia & Graphic Design", "Movie Theaters",
    ],
    "TRAVEL_HOSPITALITY": [
        "Airlines", "Hospitality", "Travel Agencies & Services", "Restaurants", "Food Service", "Recreation",
        "Sports Teams & Leagues", "Gambling & Gaming",
    ],
    "UTILITIES": [
        "Utilities", "Power", "Environmental", "Waste Treatment, Environmental Services & Recycling",
        "Facilities Management & Commercial Cleaning",
    ],
    None: [
        "Other", "Others", "Consulting", "Management Consulting", "Business Services", "Human Resources & Staffing",
        "Law Firms & Legal Services", "Real Estate", "Security Products & Services", "Marketing",
        "Translation & Linguistic Services", "Funeral Homes & Funeral Related Services",
    ],
}

# Lower-cased Salesforce Industry -> vertical code (None = no vertical).
INDUSTRY_TO_VERTICAL: dict[str, str | None] = {
    industry.lower(): code for code, industries in _GROUPS.items() for industry in industries
}
NAME_OF = dict(VERTICALS)
