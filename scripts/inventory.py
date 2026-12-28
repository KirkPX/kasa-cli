#!/usr/bin/env python3
"""Extract wire operation names from python-kasa and decompiled Kasa Java."""
import argparse
import ast
from collections import defaultdict
import json
from pathlib import Path
import re

METHOD = re.compile(r"(?:get|set|add|edit|remove|delete|start|stop|reset|reboot|bind|unbind|erase|clear|sync|enable|disable|control|modify|download|check|calibrate|test|query|change)(?:_[a-zA-Z0-9_]+|[A-Z][a-zA-Z0-9_]*)$")
PAYLOAD_FIELDS = {"start_id", "start_index", "start_type", "reset_list", "change_state"}
WIRE_NAME = re.compile(r"^[A-Za-z][A-Za-z0-9_]{2,90}$")
IOT_MODULE = re.compile(r"^[a-zA-Z][a-zA-Z0-9_.]*$")
HTTP_VERBS = dict(b="DELETE", f="GET", g="HEAD", m="OPTIONS", n="PATCH", o="POST", p="PUT")
APP_PATH = re.compile(r"^[-a-zA-Z0-9_./{}=:%]+$")


def text(node, constants):
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    if isinstance(node, ast.Attribute):
        return constants.get(node.attr)
    if isinstance(node, ast.Name):
        return constants.get(node.id)
    return None


def constants_in(tree):
    constants = {}
    for node in ast.walk(tree):
        if isinstance(node, (ast.Assign, ast.AnnAssign)):
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            value = text(node.value, {})
            if value is not None:
                for target in targets:
                    if isinstance(target, ast.Name):
                        constants[target.id] = value
                    elif isinstance(target, ast.Attribute):
                        constants[target.attr] = value
    return constants


def assigned_words(tree):
    words = defaultdict(set)
    for node in ast.walk(tree):
        if isinstance(node, (ast.Assign, ast.AnnAssign)):
            value = text(node.value, {})
            if value is None:
                continue
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            for target in targets:
                if isinstance(target, ast.Name):
                    words[target.id].add(value)
    return words


def fixture_data(root, rows):
    counts = {}
    for family in ("smart", "iot"):
        files = sorted((root / "tests" / "fixtures" / family).rglob("*.json"))
        counts[family] = len(files)
        for file in files:
            data = json.loads(file.read_text())
            if not isinstance(data, dict):
                raise ValueError(f"Unexpected device fixture: {file}")
            evidence = str(file.relative_to(root / "tests" / "fixtures"))
            if family == "smart":
                for key, value in data.items():
                    if (METHOD.fullmatch(key) or key in {"component_nego", "qs_component_nego", "fw_download", "multipleRequest"}) and isinstance(value, (dict, list)):
                        rows[("SMART", key)].add(evidence)
            else:
                for module, members in data.items():
                    if module in {"discovery_result", "context"} or not IOT_MODULE.fullmatch(module) or not isinstance(members, dict):
                        continue
                    for method, value in members.items():
                        if METHOD.fullmatch(method) and isinstance(value, (dict, list)):
                            rows[("IOT", f"{module}.{method}")].add(evidence)
    return counts


def local_inventory(root):
    rows = defaultdict(set)
    counts = fixture_data(root, rows)
    for family in ("smart", "iot"):
        files = sorted((root / "kasa" / family).rglob("*.py"))
        counts[f"{family} modules"] = len([file for file in files if file.parent.name == "modules" and file.name != "__init__.py"])
        trees = [(file, ast.parse(file.read_text())) for file in files]
        registered = defaultdict(set)
        if family == "iot":
            for file, tree in trees:
                constants = constants_in(tree)
                for node in ast.walk(tree):
                    if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "add_module":
                        for arg in node.args:
                            if isinstance(arg, ast.Call) and isinstance(arg.func, ast.Name) and len(arg.args) >= 2:
                                module = text(arg.args[1], constants)
                                if module:
                                    registered[arg.func.id].add(module)
            registered["Emeter"].update({"emeter", "smartlife.iot.common.emeter"})
            registered["StripEmeter"].add("emeter")
            registered["LightPreset"].add("smartlife.iot.lightStrip")
            registered["RuleModule"] = set.union(*(registered[name] for name in ("Schedule", "Antitheft", "Countdown")))
            registered["RuleModule"].add("count_down")
        if family == "iot":
            # The Wi-Fi helpers select a module through a nested function parameter.
            for file, tree in trees:
                if file.name != "iotdevice.py":
                    continue
                helper_methods = {}
                all_nodes = list(ast.walk(tree))
                for fn in (node for node in all_nodes if isinstance(node, ast.AsyncFunctionDef) and node.name in {"_scan", "_join"}):
                    for call in (node for node in ast.walk(fn) if isinstance(node, ast.Call)):
                        if isinstance(call.func, ast.Attribute) and call.func.attr == "_query_helper" and len(call.args) >= 2:
                            helper_methods[fn.name] = text(call.args[1], {})
                for call in (node for node in all_nodes if isinstance(node, ast.Call)):
                    if isinstance(call.func, ast.Name) and call.func.id in helper_methods and call.args:
                        module = text(call.args[0], {})
                        method = helper_methods[call.func.id]
                        if module and method:
                            rows[("IOT", f"{module}.{method}")].add(str(file.relative_to(root / "kasa")))
        for file, tree in trees:
            evidence = str(file.relative_to(root / "kasa"))
            constants = constants_in(tree)
            classes = [node for node in tree.body if isinstance(node, ast.ClassDef)] or [tree]
            for cls in classes:
                modules = registered.get(getattr(cls, "name", ""), set())
                for node in ast.walk(cls):
                    if family == "smart":
                        candidates = []
                        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr in {"call", "query", "_query_helper"} and node.args:
                            method = text(node.args[0], constants)
                            if method and WIRE_NAME.fullmatch(method):
                                rows[("SMART", method)].add(evidence)
                        if isinstance(node, ast.Dict):
                            candidates.extend(text(key, constants) for key in node.keys)
                        if isinstance(node, (ast.Assign, ast.AnnAssign)):
                            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
                            if any(isinstance(target, ast.Name) and ("GETTER" in target.id or "QUERY" in target.id) for target in targets):
                                candidates.append(text(node.value, constants))
                        for method in candidates:
                            if method and method not in PAYLOAD_FIELDS and (METHOD.fullmatch(method) or method in {"device_reboot", "device_reset", "component_nego", "fw_download", "multipleRequest"}):
                                rows[("SMART", method)].add(evidence)
                        continue
                    if not isinstance(node, ast.Call) or not isinstance(node.func, ast.Attribute) or not node.args:
                        continue
                    fn = node.func.attr
                    if fn in {"call", "query_for_command"}:
                        target = node.args[0]
                        candidates = assigned_words(cls).get(target.id, set()) if isinstance(target, ast.Name) else set()
                        method = text(target, constants)
                        for module in modules:
                            for operation in candidates | ({method} if method else set()):
                                if WIRE_NAME.fullmatch(operation):
                                    rows[("IOT", f"{module}.{operation}")].add(evidence)
                    if fn in {"_query_helper", "_create_request"} and len(node.args) >= 2:
                        module, method = (text(arg, constants) for arg in node.args[:2])
                        if module and method:
                            rows[("IOT", f"{module}.{method}")].add(evidence)
                            if module == "smartlife.iot.smartbulb.lightingservice":
                                strip_method = "set_light_state" if method == "transition_light_state" else method
                                rows[("IOT", f"smartlife.iot.lightStrip.{strip_method}")].add(evidence)
    return rows, counts


def app_inventory(root, declarations=None):
    rows = defaultdict(set)
    interfaces = set()
    call_names = set()
    for file in sorted(root.rglob("*.java")):
        source = file.read_text(errors="replace")
        if not file.is_relative_to(root / "java"):
            call_names.update(re.findall(r"\.([a-zA-Z_$][\w$]*)\s*\(", source))
        # Retrofit's request builder establishes the short annotation names.
        imported = set(re.findall(r"^import hw0\.(\w+)\s*;", source, re.M))
        if not imported.intersection((*HTTP_VERBS, "h")) and "retrofit2.http" not in source:
            continue
        path = file.relative_to(root).with_suffix("")
        interface = str(path).replace("/", ".")
        pattern = r'^[ \t]*@(hw0\.|retrofit2\.http\.)?([bfghmnop]|DELETE|GET|HEAD|HTTP|OPTIONS|PATCH|POST|PUT)(?:\(([^\n]*)\))?\s*\n((?:\s*@[^\n]*\n)*)([^;{]+);'
        for match in re.finditer(pattern, source, re.M):
            namespace, annotation, args, annotations, declaration = match.groups()
            verb = HTTP_VERBS.get(annotation) if namespace == "hw0." or annotation in imported else None
            operation = re.search(r"\b([a-zA-Z_$][\w$]*)\s*\(", declaration)
            if (annotation == "h" and (namespace == "hw0." or annotation in imported)) or annotation == "HTTP":
                verb_match = re.search(r'\bmethod\s*=\s*"([A-Z]+)"', args or "")
                if verb_match:
                    verb = verb_match.group(1)
            if annotation in HTTP_VERBS.values() and (namespace or "import retrofit2.http." in source):
                verb = annotation
            if not verb or not operation:
                continue
            operation = operation.group(1)
            values = re.findall(r'"([^"]*)"', args or "")
            if annotation in {"h", "HTTP"}:
                path_value = re.search(r'\bpath\s*=\s*"([^"]*)"', args or "")
                values = [path_value.group(1)] if path_value else []
            raw_path = values[0] if values else ""
            endpoint, _, query = raw_path.replace("{url}", "").partition("?")
            # A fixed rule type dispatches to a separate operation at the same URL.
            selector = re.fullmatch(r"ruleType=[a-zA-Z]+", query)
            # Physical device transports are tracked in the local table.
            if "transport.local" in interface or "LocalAccessApi" in interface or "IotKLAPApi" in interface or endpoint.startswith("/stok="):
                continue
            if endpoint.startswith(("http://", "https://")):
                endpoint = re.sub(r"^https?://([^/]+)", r"//\1", endpoint)
            if endpoint and not APP_PATH.fullmatch(endpoint):
                continue
            if endpoint and not endpoint.startswith("/"):
                endpoint = "/" + endpoint
            if selector:
                endpoint += "?" + selector[0]
            if endpoint == "/" or not endpoint:
                endpoint = (endpoint or "<service URL>") + " · " + operation
            row = f"{verb} {endpoint}"
            transport = {"IoTHttpApi": "AES", "TpapAccessApi": "TPAP", "RobotHttpsApi": "Robot HTTPS"}.get(path.name)
            rows[(transport or "Cloud", row)].add(f"{path.name}.{operation}")
            if transport:
                continue
            interfaces.add(interface)
            if declarations is not None:
                previous = source[:match.start()].rstrip().split("\n")
                adjacent = []
                while previous and previous[-1].lstrip().startswith("@"):
                    adjacent.append(previous.pop())
                declarations[row].append({
                    "interface": interface, "file": file, "operation": operation, "method": verb,
                    "path": raw_path, "signature": declaration.strip(), "annotations": "\n".join(adjacent + [annotations]),
                })
    referenced = {key for key, items in rows.items() if key[0] == "Cloud" and
                  any(item.rsplit(".", 1)[-1] in call_names for item in items)}
    return rows, len(interfaces), referenced


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("python_kasa", type=Path)
    parser.add_argument("app_sources", type=Path)
    parser.add_argument("--check", type=Path, help="Check that every extracted operation has a coverage row.")
    args = parser.parse_args()
    local, totals = local_inventory(args.python_kasa)
    cloud, interfaces, referenced = app_inventory(args.app_sources)
    if not local or not cloud:
        parser.error("Expected python-kasa fixtures and decompiled Android Retrofit interfaces.")
    rows = local | cloud
    if args.check:
        documented = {(match[2], match[1]) for match in re.finditer(
            r"^\| `([^`]+)` \| (SMART|IOT|Cloud|AES|TPAP|Robot HTTPS) \|", args.check.read_text(), re.M)}
        missing = rows.keys() - documented
        if missing:
            for api, operation in sorted(missing):
                print(f"Missing coverage row: {api} {operation}")
            raise SystemExit(1)
        print(f"All {len(rows)} extracted operations appear in the report.")
        return
    print(json.dumps({
        "sources": {**totals, "Android interfaces": interfaces, "Cloud declarations with reference": len(referenced)},
        "rows": [{"api": api, "operation": op, "sources": sorted(note),
                  **({"namedReference": (api, op) in referenced} if api == "Cloud" else {})}
                 for (api, op), note in sorted(rows.items())],
    }, indent=2))


if __name__ == "__main__":
    main()
