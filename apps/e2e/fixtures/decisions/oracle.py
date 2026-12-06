#!/usr/bin/env python3
"""
Expected results of the decision scenarios (apps/e2e/tests/scenarios/decisions.*), computed WITHOUT the DMN engine:
the three policies written again as plain Python, with decimal arithmetic. 30 input vectors per scenario, each with the
result expected under the three published versions of its policy. The vectors are chosen by hand: both sides of every
threshold, the dates at the edge of a time limit, the combinations where several rules compete.

    python3 oracle.py     # rewrites *.vectors.json
"""
import json
from datetime import date, timedelta
from decimal import Decimal as D, ROUND_HALF_EVEN, getcontext
from pathlib import Path

getcontext().prec = 34
getcontext().rounding = ROUND_HALF_EVEN
HERE = Path(__file__).parent


def dec(x):
    return D(str(x))


def rounded(x, places):
    return x.quantize(D(1).scaleb(-places), rounding=ROUND_HALF_EVEN)


def out(x):
    """A decimal as the JSON number the API answers."""
    return int(x) if x == x.to_integral_value() else float(x)


def ymd(s):
    return date(*map(int, s.split("-")))


def full_years(a, b):
    return b.year - a.year - ((b.month, b.day) < (a.month, a.day))


def add_months(d, months):
    total = d.year * 12 + d.month - 1 + months
    y, m = divmod(total, 12)
    last = [31, 29 if y % 4 == 0 and (y % 100 != 0 or y % 400 == 0) else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m]
    return date(y, m + 1, min(d.day, last))


# --- personal loan -------------------------------------------------------------------------------------------------------

LOAN_POLICY = {
    1: dict(a_from=760, thin="14.9", approve_dti="0.40", decline_dti="0.55", automatic=25000, min_income=12000),
    2: dict(a_from=760, thin="15.9", approve_dti="0.36", decline_dti="0.50", automatic=15000, min_income=12000),
    3: dict(a_from=740, thin="15.9", approve_dti="0.36", decline_dti="0.50", automatic=15000, min_income=15000),
}


def florida_cap(amount):
    """Fla. Stat. 516.031 taken at the tier of the whole amount; 687.02 above."""
    return D(36) if amount <= 10000 else D(30) if amount <= 20000 else D(24) if amount <= 25000 else D(18)


def loan(v, version):
    p = LOAN_POLICY[version]
    amount, term, income, obligations = dec(v["Requested Amount"]), v["Term Months"], dec(v["Annual Income"]), dec(v["Monthly Obligations"])
    score, source = v["Credit Score"], v["Income Source"]
    adult = full_years(ymd(v["Date of Birth"]), ymd(v["Application Date"])) >= 18
    if score is None:
        band = "THIN"
    elif score >= p["a_from"]:
        band = "A"
    elif score >= 700:
        band = "B"
    elif score >= 640:
        band = "C"
    elif score >= 560:
        band = "D"
    else:
        band = "E"
    ineligible, told = [], []
    if not adult:
        ineligible.append("not_of_legal_age")
    if source == "none":
        ineligible.append("unable_to_verify_income")
    if band == "E":
        ineligible.append("credit_history")
    if income < p["min_income"]:
        ineligible.append("income_insufficient")
    short, long = {"A": ("4.9", "5.4"), "B": ("6.4", "7.1"), "C": ("9.2", "10.4"), "D": ("13.9", "15.6"), "E": ("24.9", "24.9"), "THIN": (p["thin"], p["thin"])}[band]
    rate = D(short if term <= 36 else long)
    if amount < 2000:
        rate += D("1.5")
    if amount > 50000:
        rate += D("0.35")
    if source == "self-employed":
        rate += D("0.75")
    if income >= 80000 and band in "AB":
        rate -= D("0.4")
    rate = min(rate, florida_cap(amount))
    r = rate / 1200
    instalment = rounded(amount * r / (1 - (1 + r) ** -term), 2)
    dti = D("9.9999") if income == 0 else min(D("9.9999"), rounded((obligations + instalment) * 12 / income, 4))
    excessive = dti > D(p["decline_dti"])
    # What an applicant is told: specific, never "your score", four at most.
    told = [x for x in ineligible if x != "credit_history"] + (list(v["Score Factors"]) if band == "E" else []) + (["obligations_excessive"] if excessive else [])
    if ineligible or excessive:
        outcome = "decline"
    elif dti > D(p["approve_dti"]) or band in ("THIN", "D"):
        outcome = "refer"
    else:
        outcome = "approve"
    if outcome == "decline":
        authority = ("none", False)
    elif outcome == "approve" and amount <= p["automatic"]:
        authority = ("automatic", False)
    elif amount > 100000 or (amount > 50000 and band in ("C", "D", "THIN")):
        authority = ("senior_reviewer", True)
    elif amount > 50000:
        authority = ("senior_reviewer", False)
    else:
        authority = ("reviewer", False)
    return {"Credit Band": band, "Ineligibility Reasons": ineligible, "Offered Rate": out(rate), "Monthly Instalment": out(instalment),
            "Debt To Income": out(dti), "Outcome": outcome, "Principal Reasons": told[:4], "Authority": {"role": authority[0], "four eyes": authority[1]}}


def loan_vectors():
    base = {"Requested Amount": 12000, "Term Months": 36, "Annual Income": 54000, "Monthly Obligations": 900, "Credit Score": 780, "Score Factors": [], "Income Source": "employed", "Date of Birth": "1988-04-12", "Application Date": "2025-03-01"}
    factors = ["delinquent_obligations", "too_many_inquiries"]
    rows = [
        ("good salary, good score", {}),
        ("score 760: band A begins", {"Credit Score": 760}), ("score 759: still band B in v1, A in v3", {"Credit Score": 759}), ("score 740", {"Credit Score": 740}), ("score 739", {"Credit Score": 739}),
        ("score 700: band B begins", {"Credit Score": 700}), ("score 699", {"Credit Score": 699}), ("score 640", {"Credit Score": 640}), ("score 639: refer", {"Credit Score": 639}),
        ("score 560", {"Credit Score": 560, "Requested Amount": 8000}), ("score 559: declined for the factors of the report", {"Credit Score": 559, "Score Factors": factors}), ("best score", {"Credit Score": 850}),
        ("worst score, large: the Florida cap holds", {"Credit Score": 300, "Requested Amount": 25000.01, "Annual Income": 240000, "Score Factors": ["insufficient_number_of_credit_references"]}),
        ("thin file", {"Credit Score": None}), ("thin file, large amount, good income", {"Credit Score": None, "Requested Amount": 60000, "Term Months": 84, "Annual Income": 180000}),
        ("amounts with tenths of a cent of rounding", {"Requested Amount": 10000.1, "Monthly Obligations": 0.2}),
        ("term 37: the long grid", {"Term Months": 37}), ("small ticket surcharge", {"Requested Amount": 1999.99, "Term Months": 12}), ("exactly 2000: none", {"Requested Amount": 2000, "Term Months": 12}),
        ("no verifiable income", {"Income Source": "none"}), ("self-employed", {"Income Source": "self-employed", "Credit Score": 705}), ("retired at 83: the same as a salary", {"Income Source": "other income", "Date of Birth": "1941-04-12", "Term Months": 84}),
        ("turns 18 the day of the application", {"Date of Birth": "2007-03-01", "Annual Income": 24000, "Monthly Obligations": 200, "Requested Amount": 3000}), ("17 until tomorrow", {"Date of Birth": "2007-03-02", "Annual Income": 24000, "Monthly Obligations": 200, "Requested Amount": 3000}), ("born on February 29", {"Date of Birth": "2004-02-29", "Application Date": "2022-02-28", "Annual Income": 24000, "Monthly Obligations": 200, "Requested Amount": 3000}),
        ("every reason at once: four are told", {"Annual Income": 0, "Income Source": "none", "Credit Score": 400, "Score Factors": factors, "Date of Birth": "2010-01-01", "Term Months": 84}),
        ("debt to income between the limits", {"Monthly Obligations": 1350, "Requested Amount": 20000, "Term Months": 48}), ("income of exactly 12000", {"Annual Income": 12000, "Monthly Obligations": 100, "Requested Amount": 3000, "Term Months": 24}),
        ("largest loan, preferred customer", {"Requested Amount": 150000, "Term Months": 84, "Annual Income": 240000, "Monthly Obligations": 1500}), ("50,000.01 crosses two thresholds", {"Requested Amount": 50000.01, "Term Months": 60, "Annual Income": 130000, "Credit Score": 690}),
    ]
    return [(name, {**base, **change}) for name, change in rows]


# --- customer risk -------------------------------------------------------------------------------------------------------------

RISK_POLICY = {
    1: dict(country_high=30, medium_from=25, media=25, msb_enhanced=False, interval_high=12),
    2: dict(country_high=35, medium_from=20, media=25, msb_enhanced=False, interval_high=12),
    3: dict(country_high=35, medium_from=20, media=40, msb_enhanced=True, interval_high=9),
}
DOCUMENT_ORDER = ["identity", "proof_of_address", "company_registry", "msb_registration", "beneficial_owners", "trust_deed", "source_of_funds", "source_of_wealth"]


def risk(v, version):
    p = RISK_POLICY[version]
    kind, country, pep, layers = v["Customer Type"], v["Country Risk"], v["PEP Status"], v["Ownership Layers"]
    product = max([0] + [{"savings": 2, "checking account": 5, "trade finance": 18, "private banking": 20, "crypto": 30}.get(x, 0) for x in v["Products"]])
    score = {"trust": 20, "company": 8, "msb": 10, "individual": 0}[kind]
    score += {"medium": 10, "high": p["country_high"]}.get(country, 0)
    score += {"domestic": 25, "associate": 25, "foreign": 40, "none": 0}[pep]
    score += p["media"] if v["Adverse Media"] else 0
    turnover = dec(v["Monthly Turnover"])
    score += 15 if turnover >= 50000 else 5 if turnover >= 10000 else 0
    score += {"introducer": 12, "online": 3, "branch": 0}[v["Channel"]]
    score += 15 if layers is not None and layers >= 3 else 0
    score += product
    if v["Sanctions Match"] or country == "prohibited":
        override = "unacceptable"
    elif pep == "foreign" or (country == "high" and pep != "none"):
        override = "high"
    else:
        override = "none"
    rating = override if override != "none" else "low" if score < p["medium_from"] else "medium" if score < 60 else "high"
    if rating == "unacceptable":
        level = "refuse"
    elif rating == "high" or kind == "trust" or v["Adverse Media"] or (p["msb_enhanced"] and kind == "msb"):
        level = "enhanced"
    elif rating == "medium" or kind != "individual":
        level = "standard"
    else:
        level = "simplified"
    docs = set()
    if level != "refuse":
        docs.add("identity")
        if kind == "trust":
            docs.add("trust_deed")
        if kind == "msb":
            docs.add("msb_registration")
        if level in ("standard", "enhanced"):
            docs.add("proof_of_address")
            if kind in ("company", "msb"):
                docs.add("company_registry")
            if kind in ("company", "trust", "msb"):
                docs.add("beneficial_owners")
        if level == "enhanced":
            docs.add("source_of_funds")
            if pep != "none":
                docs.add("source_of_wealth")
    months = None if rating == "unacceptable" else (p["interval_high"] if pep == "none" else 6) if rating == "high" else 36 if rating == "medium" else 60
    review = None if months is None else add_months(ymd(v["Onboarding Date"]), months).isoformat()
    return {"Risk Score": score, "Risk Rating": rating, "Due Diligence": level, "Required Documents": [d for d in DOCUMENT_ORDER if d in docs], "Next Review": review}


def risk_vectors():
    base = {"Customer Type": "individual", "Country Risk": "low", "PEP Status": "none", "Sanctions Match": False, "Adverse Media": False, "Products": ["checking account"], "Monthly Turnover": 3200, "Channel": "branch", "Ownership Layers": None, "Onboarding Date": "2025-02-10"}
    company = {"Customer Type": "company", "Ownership Layers": 1, "Products": ["checking account"], "Monthly Turnover": 40000}
    rows = [
        ("salaried client", {}), ("no products", {"Products": []}), ("savings only", {"Products": ["savings"]}), ("the riskiest product counts once", {"Products": ["savings", "checking account", "crypto"]}), ("unknown product counts nothing", {"Products": ["vault"]}),
        ("medium country, online", {"Country Risk": "medium", "Channel": "online"}), ("exactly 20 points: low in v1, medium after", {"Country Risk": "medium", "Monthly Turnover": 10000}), ("24 points, one short of v1's medium", {"Customer Type": "company", "Ownership Layers": 0, "Country Risk": "low", "Products": ["savings"], "Channel": "introducer", "Monthly Turnover": 9999.99, "PEP Status": "none"}),
        ("25 points: medium", {"Customer Type": "company", "Ownership Layers": 0, "Channel": "introducer"}), ("60 points: high", {"Adverse Media": True, "Customer Type": "company", "Ownership Layers": 2, "Channel": "introducer", "Country Risk": "medium"}), ("59.99 turnover threshold", {"Monthly Turnover": 49999.99, "Products": ["private banking"]}), ("50,000 turnover", {"Monthly Turnover": 50000, "Products": ["private banking"]}),
        ("domestic PEP", {"PEP Status": "domestic"}), ("foreign PEP is high by law", {"PEP Status": "foreign"}), ("associate in a high-risk country is high by law", {"PEP Status": "associate", "Country Risk": "high"}), ("high-risk country alone", {"Country Risk": "high"}),
        ("sanctions", {"Sanctions Match": True}), ("prohibited country", {"Country Risk": "prohibited"}), ("both, with a foreign PEP", {"Sanctions Match": True, "Country Risk": "prohibited", "PEP Status": "foreign"}),
        ("adverse media on an otherwise low client", {"Adverse Media": True}), ("simple company", company), ("company with three layers", {**company, "Ownership Layers": 3}), ("company with trade finance through an introducer", {**company, "Products": ["trade finance"], "Channel": "introducer"}),
        ("trust, even low", {"Customer Type": "trust", "Products": [], "Ownership Layers": 0}), ("complex trust of a medium country", {"Customer Type": "trust", "Country Risk": "medium", "Ownership Layers": 4, "Monthly Turnover": 75000}), ("money services business: standard, enhanced in v3", {"Customer Type": "msb", "Products": ["savings"]}), ("money services business online in a high-risk country", {"Customer Type": "msb", "Country Risk": "high", "Channel": "online"}),
        ("onboarded on 29 February", {"Onboarding Date": "2024-02-29"}), ("review date at the end of a month", {"PEP Status": "foreign", "Onboarding Date": "2024-08-31"}), ("everything at once", {"Customer Type": "trust", "Country Risk": "high", "PEP Status": "domestic", "Adverse Media": True, "Products": ["crypto", "private banking"], "Monthly Turnover": 90000, "Channel": "introducer", "Ownership Layers": 5}),
    ]
    return [(name, {**base, **change}) for name, change in rows]


# --- card dispute ------------------------------------------------------------------------------------------------------------------

DISPUTE_POLICY = {
    1: dict(cancelled=60, credit_days=10, automatic=50, repeated=3),
    2: dict(cancelled=90, credit_days=5, automatic=50, repeated=3),
    3: dict(cancelled=90, credit_days=5, automatic=30, repeated=2),
}


def dispute(v, version):
    p = DISPUTE_POLICY[version]
    amount, reason, debit, learned = dec(v["Amount"]), v["Reason"], v["Card Type"] == "debit", v["Days To Report"]
    told = ymd(v["Dispute Date"])
    days = (told - ymd(v["Statement Date"])).days
    limit = {"unauthorized": 120, "not received": 120, "not as described": 120, "duplicate": 90, "cancelled": p["cancelled"]}[reason]
    in_time = days <= limit
    age = int(v["Account Age"][1:-1])
    signals = sum([v["Disputes Last Year"] >= p["repeated"], age < 180, amount > 2000])
    # Regulation Z: $50 at most. Regulation E: $50, $500 after two business days, nothing when the card was not lost.
    if reason != "unauthorized":
        liability = D(0) if in_time else amount
    elif not debit:
        liability = min(amount, D(50))
    elif learned is None:
        liability = D(0) if in_time else amount
    else:
        liability = min(amount, D(50) if learned <= 2 else D(500))
    credit = amount - liability if in_time and debit else D(0)
    held = amount if in_time and not debit else D(0)
    if not debit:
        by, resolve = 30, 60
    elif age <= 30:
        by, resolve = 20, 90
    else:
        by, resolve = p["credit_days"], 90 if v["Point Of Sale"] else 45
    evidence = []
    if in_time:
        evidence.append("written_confirmation")
        if reason in ("not received", "not as described") and not debit:
            evidence.append("merchant_contact")
        if reason == "not as described":
            evidence.append("photos")
        if reason == "cancelled":
            evidence.append("cancellation_notice")
    if not in_time and reason != "unauthorized":
        route = ("reject", "PT0S")
    elif signals >= 2:
        route = ("investigations", "P5D")
    elif reason == "unauthorized":
        route = ("fraud", "PT4H")
    elif signals == 0 and amount <= p["automatic"]:
        route = ("automatic", "PT0S")
    elif amount > 1000:
        route = ("disputes", "P1D")
    else:
        route = ("disputes", "P3D")
    return {"Days Elapsed": days, "In Time": in_time, "Signals": signals, "Client Liability": out(liability), "Provisional Credit": out(credit), "Amount Not Collectable": out(held),
            "Credit Due": (told + timedelta(days=by)).isoformat() if in_time else None, "Resolve By": (told + timedelta(days=resolve)).isoformat(), "Evidence": evidence, "Route": {"queue": route[0], "sla": route[1]}}


def dispute_vectors():
    base = {"Statement Date": "2025-01-10", "Dispute Date": "2025-02-01", "Amount": 24.99, "Card Type": "debit", "Reason": "duplicate", "Point Of Sale": True, "Days To Report": None, "Disputes Last Year": 0, "Account Age": "P1460D"}
    fraud = {"Reason": "unauthorized", "Amount": 410}
    rows = [
        ("small duplicate", {}), ("exactly 50: automatic in v1", {"Amount": 50}), ("50.01: a person", {"Amount": 50.01}), ("exactly 30: automatic always", {"Amount": 30}), ("30.01: automatic until v3", {"Amount": 30.01}),
        ("duplicate on day 90", {"Dispute Date": "2025-04-10"}), ("duplicate on day 91", {"Dispute Date": "2025-04-11"}), ("before the statement is sent", {"Dispute Date": "2025-01-09"}),
        ("cancelled on day 60", {"Reason": "cancelled", "Dispute Date": "2025-03-11", "Amount": 120}), ("cancelled on day 61: late in v1 only", {"Reason": "cancelled", "Dispute Date": "2025-03-12", "Amount": 120}), ("cancelled on day 91: late always", {"Reason": "cancelled", "Dispute Date": "2025-04-11", "Amount": 120}), ("across a leap day: day 120", {"Reason": "not received", "Statement Date": "2024-01-01", "Dispute Date": "2024-04-30", "Amount": 300}), ("across a leap day: day 121", {"Reason": "not received", "Statement Date": "2024-01-01", "Dispute Date": "2024-05-01", "Amount": 300}),
        ("unauthorized, card not lost: no liability", fraud), ("lost card told in 2 business days: $50", {**fraud, "Days To Report": 2}), ("lost card told on day 3: $500", {**fraud, "Days To Report": 3, "Amount": 1900}), ("liability is never more than the payment", {**fraud, "Days To Report": 9, "Amount": 32.5}), ("credit card: $50 at most, nothing collected", {**fraud, "Card Type": "credit", "Point Of Sale": False}), ("unauthorized after 121 days: a person, not a rejection", {**fraud, "Dispute Date": "2025-05-12"}),
        ("credit card, not as described", {"Card Type": "credit", "Reason": "not as described", "Amount": 700, "Point Of Sale": False}), ("debit card, not as described", {"Reason": "not as described", "Amount": 700}), ("not a point of sale: 45 days to resolve", {"Reason": "not received", "Amount": 1200, "Point Of Sale": False}),
        ("exactly 1000", {"Reason": "not received", "Amount": 1000}), ("1000.01: one day", {"Reason": "not received", "Amount": 1000.01}), ("two disputes: a signal in v3", {"Disputes Last Year": 2, "Amount": 40}), ("three disputes", {"Disputes Last Year": 3, "Amount": 640}), ("account of 179 days", {"Account Age": "P179D", "Amount": 640}), ("account of exactly 180 days", {"Account Age": "P180D", "Amount": 640}), ("new account: 20 days to credit", {"Account Age": "P30D", "Amount": 640}),
        ("new client, repeated, large: investigated and credited", {**fraud, "Account Age": "P60D", "Disputes Last Year": 4, "Amount": 5400, "Days To Report": 1}),
    ]
    return [(name, {**base, **change}) for name, change in rows]


for key, model, vectors, policy in [("loan-underwriting", "Personal loan underwriting", loan_vectors, loan), ("customer-risk", "Customer risk rating", risk_vectors, risk), ("card-dispute", "Card dispute triage", dispute_vectors, dispute)]:
    rows = vectors()
    assert len(rows) == 30 and len({n for n, _ in rows}) == 30, key
    data = [{"name": n, "inputs": i, "expected": {f"v{k}": policy(i, k) for k in (1, 2, 3)}} for n, i in rows]
    differs = {k: sum(d["expected"]["v1"] != d["expected"][k] for d in data) for k in ("v2", "v3")}
    (HERE / f"{key}.vectors.json").write_text(json.dumps({"template": key, "model": model, "vectors": data}, indent=1, ensure_ascii=False) + "\n")
    print(key, len(rows), "vectors; differing from v1:", differs)
