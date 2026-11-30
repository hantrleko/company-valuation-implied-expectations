"""Read targeted period-end facts from original SEC inline XBRL."""

from decimal import Decimal, InvalidOperation
import hashlib
import xml.etree.ElementTree as ET

XBRL = {"instance": "http://www.xbrl.org/2003/instance", "dim": "http://xbrl.org/2006/xbrldi"}
INLINE = "{http://www.xbrl.org/2013/inlineXBRL}nonFraction"
SHARES = "us-gaap:CommonStockSharesOutstanding"


def period_contexts(root, cik, report_end, config):
    result = {}
    common_classes = [[(axis, config["commonShareClassMember"])] for axis in config.get("commonShareClassAxes", [])]
    for context in root.findall(".//instance:context", XBRL):
        ident = context.findtext("instance:entity/instance:identifier", namespaces=XBRL)
        instant = context.findtext("instance:period/instance:instant", namespaces=XBRL)
        if not ident or not ident.isdecimal() or int(ident) != int(cik) or instant != report_end:
            continue
        if context.findall(".//dim:typedMember", XBRL):
            continue
        dimensions = [(item.get("dimension"), item.text) for item in context.findall(".//dim:explicitMember", XBRL)]
        if not dimensions or dimensions in common_classes:
            result[context.attrib["id"]] = not dimensions
    return result


def declared_units(root):
    return {unit.attrib["id"]: unit.findtext("instance:measure", namespaces=XBRL)
            for unit in root.findall(".//instance:unit", XBRL)}


def numeric_value(element):
    format_name = element.get("format", "").split(":")[-1]
    if format_name in ("fixed-zero", "zerodash"):
        return Decimal(0)
    if format_name not in ("", "num-dot-decimal", "numdotdecimal"):
        raise ValueError(f"Unsupported SEC number format {format_name}")
    printed = "".join(element.itertext()).strip().replace(",", "").replace("\xa0", "")
    try:
        value = Decimal(printed).scaleb(int(element.get("scale", "0")))
        if not value.is_finite():
            raise ValueError("Nonfinite SEC fact")
        return -value if element.get("sign") == "-" else value
    except InvalidOperation as error:
        raise ValueError("Unparseable numeric SEC fact") from error


def inline_period_shares(raw, cik, report_end, config):
    root = ET.fromstring(raw)
    contexts = period_contexts(root, cik, report_end, config)
    units = declared_units(root)
    matches = []
    for item in root.iter(INLINE):
        context = item.get("contextRef")
        measure = units.get(item.get("unitRef")) or ""
        if item.get("name") != SHARES or context not in contexts or measure.split(":")[-1] != "shares":
            continue
        if item.get("{http://www.w3.org/2001/XMLSchema-instance}nil") in ("true", "1"):
            continue
        value = numeric_value(item)
        if value <= 0 or value != value.to_integral_value():
            raise ValueError("Invalid period-end share count")
        matches.append((value, item.get("id", ""), contexts[context]))
    if not matches:
        return None
    values = {value for value, _, _ in matches}
    if len(values) != 1:
        raise ValueError("Ambiguous ordinary shares for the report end")
    scope = "consolidated" if any(item[2] for item in matches) else config["commonShareClassMember"]
    return {"value": float(values.pop() / 1_000_000), "line": f"Original iXBRL · {SHARES} · {scope} · {report_end}",
            "sourceHash": hashlib.sha256(raw).hexdigest(), "inlineFactIds": sorted({item[1] for item in matches if item[1]})}
