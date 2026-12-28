#!/usr/bin/env python3
"""Build request contracts from the annotated Java in Kasa Android 3.4.703."""
import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path
import re

from inventory import app_inventory

STRINGS = {"String", "CharSequence", "Character"}
INTEGERS = {"int", "Integer", "long", "Long", "byte", "Byte", "short", "Short"}
NUMBERS = {"float", "Float", "double", "Double", "BigDecimal", "Number"}
ARRAYS = {"List", "ArrayList", "Collection", "Set", "Iterable"}
SERVICE_APIS = {
    "AclAuthApi": "app", "AccountApi": "app", "AsyncApi": "app", "BillingApi": "app",
    "CloudVideoApi": "app", "CloudVideoApiV2": "app", "DailySummaryApi": "app",
    "FamilyApi": "app", "GeofencingApi": "app", "IoTMessagePushApi": "app",
    "PrivacyPolicyApi": "app", "WeeklyReportApi": "app", "TapoCareNotificationApi": "app",
    "AuthApi": "security", "CertificateApi": "cvm",
    "AlexaLinkApi": "alexa", "TapoAlexaApi": "alexa", "GoogleSmartHomeApi": "google",
    "GroupApi": "app", "KasaDataMigrationApi": "app", "RegionCodeApi": "app",
    "RobotThingApi": "app", "ShareApi": "app", "SmartApi": "app", "ThingApi": "app",
}
# Constant annotation values referenced from API interfaces.
CONSTANTS = {
    "FirebaseAnalytics.Param.INDEX": "index",
    "FirebaseAnalytics.Param.ITEM_ID": "item_id",
    "FirebaseAnalytics.Param.METHOD": "method",
    "FirebaseAnalytics.Param.SOURCE": "source",
    "FirebaseAnalytics.Param.TYPE": "type",
    "FirebaseAnalytics.Param.LEVEL": "level",
    "FirebaseAnalytics.Param.CONTENT_TYPE": "content_type",
    "RtspHeaders.Values.SEQ": "seq",
    "Location.TIMEZONE": "timezone",
}
ANNOTATION = re.compile(r'@([\w.]+)(?:\(((?:"(?:\\.|[^"\\])*"|[^()"])*)\))?')
TYPE = r'[\w.$?]+(?:\s*<[^;{]+?>)?(?:\s*\[\s*\])?(?:\.\.\.)?'
FIELDS = re.compile(rf'^    (?:public|protected|private)\s+(?:(?:final|volatile)\s+)*({TYPE})\s+(\w+)\s*(?:=[^;\n]+)?;', re.M)
PACKAGE_FIELDS = re.compile(rf'^    (?!public |protected |private |static |return )({TYPE})\s+(\w+)\s*(?:=[^;\n]+)?;', re.M)
DECL = re.compile(r'^\s*([\w.$]+(?:\s*<.*>)?)\s+(\w+)\((.*)\)$', re.S)
CLASS = re.compile(r'\b(class|enum)\s+(\w+)(?:<([^{}]+?)>)?(?:\s+extends\s+([^\s{]+(?:\s*<[^}]+?>)?))?')
RENAMED = re.compile(r'/\* JADX INFO: renamed from: ([A-Za-z_$][\w$]*),[^*]*\*/')
IMPORT = re.compile(r'^import\s+([\w.$]+);', re.M)
ARRAY = re.compile(r'^(.*?)(?:\[\s*\]|\.\.\.)$')
SAFE_ROUTE = re.compile(r'^/[\w{}/.=-]*(?:\?[\w.=&-]+)?$')
BODY_ALIASES = {"e", "g", "i", "n", "JsonElement", "JsonObject", "JsonArray", "JSONObject", "JSONArray"}
WEB_UPLOADS = {
    "uploadAccountAvatar": ("/res/uploadAccountAvatar", "accountAvatar"),
    "uploadDeviceAvatar": ("/res/uploadDeviceAvatar", "deviceAvatar"),
    "uploadDeviceConfigInfo": ("/res/uploadDeviceConfigInfo", "deviceConfig"),
}


def split_parts(text):
    result = []
    angle = paren = square = 0
    quote = escape = False
    start = 0
    for index, char in enumerate(text):
        if quote:
            if char == '"' and not escape:
                quote = False
            escape = char == "\\" and not escape
            continue
        if char == '"':
            quote = True
        elif char == "<":
            angle += 1
        elif char == ">":
            angle -= 1
        elif char == "(":
            paren += 1
        elif char == ")":
            paren -= 1
        elif char == "[":
            square += 1
        elif char == "]":
            square -= 1
        elif char == "," and angle == paren == square == 0:
            result.append(text[start:index].strip())
            start = index + 1
    if text[start:].strip():
        result.append(text[start:].strip())
    return result


def generic(type_name):
    base, found, rest = type_name.partition("<")
    return (base.strip(), split_parts(rest.rsplit(">", 1)[0]) if found else [])


def annotation_value(arg):
    arg = arg or ""
    conf = re.search(r'(?:^|\bvalue\s*=\s*)"([\w./-]+)"', arg.strip())
    return conf[1] if conf else CONSTANTS.get(arg.strip())


class UnknownType(ValueError):
    pass


class ModelIndex:
    def __init__(self, root):
        self.root = root
        self.by_short = defaultdict(list)
        self.models = {}
        self.sources = {}
        for directory in ("tplink", "tplinkra/tplink/appserver"):
            for file in (root / "com" / directory).rglob("*.java"):
                path = file.relative_to(root).with_suffix("").as_posix().replace("/", ".")
                self.by_short[file.stem].append(path)

    def read(self, path):
        if path not in self.sources:
            file = self.root.joinpath(*path.split(".")).with_suffix(".java")
            if not file.exists():
                parent, _, child = path.rpartition(".")
                if not parent.startswith(("com.tplink.", "com.tplinkra.")):
                    raise FileNotFoundError(path)
                parent_source, _ = self.read(parent)
                nested = re.search(rf'^    (?:public |protected |private |static |final )*(?:class|enum) {re.escape(child)}\b.*?^    }}',
                                   parent_source, re.M | re.S)
                if not nested:
                    raise FileNotFoundError(path)
                imports = "\n".join(IMPORT.findall(parent_source))
                source = "\n".join("import " + name + ";" for name in imports.splitlines()) + "\n" + "\n".join(
                    line.removeprefix("    ") for line in nested[0].splitlines())
            else:
                source = file.read_text(errors="replace")
            imports = {v.rsplit(".", 1)[-1]: v for v in IMPORT.findall(source)}
            self.sources[path] = (source, imports)
        return self.sources[path]

    def resolve(self, name, context):
        _, imports = self.read(context)
        if name in imports:
            return imports[name]
        source, _ = self.read(context)
        if re.search(rf'^    (?:public |protected |private |static |final )*(?:class|enum) {re.escape(name)}\b', source, re.M):
            return f"{context}.{name}"
        prefix = context.rsplit(".", 1)[0]
        local = f"{prefix}.{name}"
        if local in self.by_short.get(name, []):
            return local
        if name.startswith(("com.tplink.", "com.tplinkra.", "java.", "com.google.gson.")):
            return name
        choices = self.by_short.get(name, [])
        if len(choices) == 1:
            return choices[0]
        raise UnknownType(name)

    def type(self, source_type, context, variables=None):
        variables = variables or {}
        value = source_type.strip()
        value = re.sub(r'^\?\s+extends\s+', "", value)
        arr = ARRAY.fullmatch(value)
        if arr:
            if arr[1].strip() == "byte":
                return ["list", "integer"]
            return ["list", self.type(arr[1], context, variables)]
        base, args = generic(value)
        if base in variables:
            return variables[base]
        simple = base.rsplit(".", 1)[-1]
        if simple in STRINGS:
            return "string"
        if simple in INTEGERS:
            return "integer"
        if simple in NUMBERS:
            return "number"
        if simple in {"boolean", "Boolean"}:
            return "boolean"
        if simple in {"Void", "void", "Unit"}:
            return "empty"
        if simple in {"Object", "?"}:
            return "json"
        if simple in ARRAYS and len(args) == 1:
            return ["list", self.type(args[0], context, variables)]
        if simple in {"Map", "HashMap", "LinkedHashMap"} and len(args) == 2:
            if args[0] not in {"String", "Integer", "Long", "int"}:
                raise UnknownType(value)
            return ["map", self.type(args[1], context, variables)]
        path = self.resolve(base, context)
        if simple in BODY_ALIASES and path.startswith(("com.google.gson.", "org.json.")):
            if simple in {"i", "JsonObject", "JSONObject"}:
                return ["map", "json"]
            if simple in {"e", "JsonArray", "JSONArray"}:
                return ["list", "json"]
            return "json"
        if not path.startswith(("com.tplink.", "com.tplinkra.")):
            raise UnknownType(path)
        params = [self.type(arg, context, variables) for arg in args]
        model_id = path.removeprefix("com.tplink.")
        if params:
            model_id += "<" + ",".join(json.dumps(item, separators=(",", ":")) for item in params) + ">"
        if model_id in self.models:
            if self.models[model_id] is None:
                raise UnknownType(f"recursive class {simple}")
            return ["ref", model_id]
        self.models[model_id] = None
        try:
            self.models[model_id] = self.model(path, params)
        except (UnknownType, FileNotFoundError):
            del self.models[model_id]
            raise UnknownType(path)
        return ["ref", model_id]

    def model(self, context, parameters):
        source, _ = self.read(context)
        model = CLASS.search(re.sub(r'^\s*@Metadata\([^\n]*\)\s*$', "", source, flags=re.M))
        if not model:
            raise UnknownType(context)
        if model[1] == "enum":
            prefix = source[model.end():].lstrip().removeprefix("{").split(";", 1)[0]
            values = []
            for expression in split_parts(prefix):
                match = re.search(r'\b([A-Z][A-Z0-9_]*)\s*(?:\(|$)', expression)
                if match:
                    serialized = re.search(r'@SerializedName\("([^"]+)"\)', expression)
                    values.append(serialized[1] if serialized else match[1])
            if not values:
                raise UnknownType(context)
            return ["enum", *values]
        variables = dict(zip((v.split()[0] for v in split_parts(model[3] or "")), parameters))
        fields = {}
        parent = model[4]
        if parent and not parent.startswith(("java.", "Enum", "Object", "Exception")):
            inherited = self.type(parent, context, variables)
            if inherited[0] == "ref" and isinstance(self.models[inherited[1]], dict):
                fields.update(self.models[inherited[1]])
        candidates = list(FIELDS.finditer(source))
        if context.startswith("com.tplinkra.tplink.appserver.internal."):
            candidates.extend(PACKAGE_FIELDS.finditer(source))
        for field in candidates:
            field_type, name = field.groups()
            # Field blocks use the original wire name when JADX has renamed a collision.
            lines = source[:field.start()].rstrip().splitlines()
            adjacent = []
            while lines and (lines[-1].lstrip().startswith("@") or RENAMED.search(lines[-1])):
                adjacent.append(lines.pop())
            annotation = " ".join(adjacent)
            serialized = next((annotation_value(m[2]) for m in ANNOTATION.finditer(annotation)
                               if m[1].endswith("SerializedName")), None)
            renamed = RENAMED.search(annotation)
            wire_name = serialized or (renamed[1] if renamed else name)
            fields[wire_name] = self.type(field_type, context, variables)
        return fields


def legacy_contracts(index):
    """Follow the older SDK's actual root POST call and request registration."""
    package = "com.tplinkra.tplink.appserver"
    helper = package + ".internal.AppServerHelper"
    source, _ = index.read(helper)
    factory, imports = index.read(package + ".AppServerRequestFactory")
    methods = {}
    for value, kind in re.findall(r'requestClzMap\.put\(("[A-Za-z]+"|\w+\.\w+), (\w+)\.class\)', factory):
        wire = value.strip('"')
        if "." in wire:
            owner, _, field = wire.partition(".")
            constants, _ = index.read(imports[owner])
            constant = re.search(r'\b' + field + r'\s*=\s*"([A-Za-z]+)"', constants)
            if not constant:
                continue
            wire = constant[1]
        methods[kind] = wire
    builder = re.compile(r'new AppServerHttpClient\.Builder\(\)([^\n]+)\.build\(\)\.post\(\)')
    routes = {}
    for match in re.finditer(r'^    public IOTResponse<[^>]+> (\w+)\(IOTRequest<(\w+)>[^\n]*\{(.*?)^    }', source, re.M | re.S):
        method, kind, block = match.groups()
        call = builder.search(block)
        if kind not in methods or not call or ".appServerUrlPath(" in call[1] or ".method(iOTRequest.getMethod())" not in call[1]:
            continue
        requested = re.search(r'\.request\((?:new (\w+)\(\)|(\w+))\)', call[1])
        received = re.search(r'\.responseClz\((\w+)\.class\)', call[1])
        if not requested or not received:
            continue
        request_type = requested[1] or next(iter(re.findall(r'\b(\w+) ' + requested[2] + r' = new \w+\(', block)), None)
        if not request_type:
            continue
        try:
            body = index.type(request_type, helper)
            result = index.type(received[1], helper)
        except (UnknownType, FileNotFoundError):
            continue
        item = {"method": "POST", "path": "/", "pathFields": [], "query": {}, "body": body, "result": result,
                "service": "legacy", "source": "AppServerHelper." + method, "rpcMethod": methods[kind]}
        routes[f"POST / · {method}"] = item
        # Both requests can be sent to the server assigned to the device.
        if method in {"getDeviceInfo", "passthrough"}:
            label = method if method != "passthrough" else "passThrough"
            routes[f"POST <service URL> · {label}"] = {**item, "serverByDevice": True}
    return routes


def route_type(declaration):
    interface = declaration["interface"]
    path = declaration["path"].replace("{url}", "")
    if interface == "com.tplink.libtpinappmessaging.cloud.nbu.api.IAMApi":
        return "iam"
    if interface == "com.tplink.libtpgoogleassistant.api.OAuthApi":
        return "oauth"
    if interface == "com.tplink.cloud.api.WebServiceV2Api" and path == "/api/v2/data/app/uploadBasicData":
        return "analytics"
    if interface == "com.tplink.cloud.api.WebServiceV2Api" and declaration["operation"] in WEB_UPLOADS:
        return WEB_UPLOADS[declaration["operation"]][1]
    if interface.startswith("com.tplink.cloud.api.") and path.startswith("/api/v2/"):
        return "signed"
    if interface.startswith("com.tplink.") and path.startswith("/"):
        if interface == "com.tplink.iot.cloud.api.AuthApi" and path == "/v1/server-info":
            return "app"
        return SERVICE_APIS.get(interface.rsplit(".", 1)[-1])
    return None


def get_contract(declaration, index):
    interface = declaration["interface"]
    operation = declaration["operation"]
    verb = declaration["method"]
    raw_path = declaration["path"]
    mode = route_type(declaration)
    if not mode:
        raise ValueError("Service or legacy method name needs evidence")
    web_upload = mode in {"accountAvatar", "deviceAvatar", "deviceConfig"}
    path = WEB_UPLOADS[operation][0] if web_upload else raw_path.replace("{url}", "")
    if not path.startswith("/"):
        path = "/" + path
    if not SAFE_ROUTE.fullmatch(path) or path.startswith("//") or path == "/":
        raise ValueError("The app supplies a variable destination")
    if verb not in {"GET", "POST", "PUT", "PATCH", "DELETE"}:
        raise ValueError("Special HTTP method")
    flags = declaration["annotations"]
    panorama = operation == "uploadPanoramaView" and path == "/v1/things/{thingName}/fullView"
    multipart = panorama or mode in {"accountAvatar", "deviceAvatar"}
    if re.search(r'@(?:hw0\.)?[el]\b', flags) and not multipart:
        raise ValueError("Special request encoding or authentication")
    match = DECL.fullmatch(declaration["signature"])
    if not match:
        raise ValueError("Java declaration could not be parsed")
    result_type, operation_name, parameters = match.groups()
    if operation_name != operation:
        raise ValueError("Operation declaration does not match")
    query = {}
    path_keys = []
    query_required = []
    input_headers = {}
    session_token_header = False
    body = None
    for param in split_parts(parameters):
        annotations = list(ANNOTATION.finditer(param))
        if len(annotations) != 1:
            raise ValueError("Parameter has unknown Retrofit annotations")
        kind, args = annotations[0].groups()
        kind = kind.rsplit(".", 1)[-1]
        value = annotation_value(args)
        java_type = ANNOTATION.sub("", param).strip().rsplit(None, 1)[0]
        if kind in {"s", "Path"}:
            if value != "url":
                if value is None:
                    raise ValueError("Path key is not a literal")
                path_keys.append(value)
        elif kind in {"t", "Query"}:
            if value is None:
                raise ValueError("Query key is not a literal")
            query[value] = index.type(java_type, interface)
            if java_type in {"int", "long", "boolean", "float", "double", "byte", "short"}:
                query_required.append(value)
        elif kind in {"a", "Body"}:
            if body is not None:
                raise ValueError("Multiple request bodies")
            body = index.type(java_type, interface)
        elif kind in {"i", "Header"} and mode == "iam" and value in {"Authorization", "X-Authorization-JWT", "x-country-code"}:
            if value == "Authorization":
                session_token_header = True
            else:
                input_headers[value] = index.type(java_type, interface)
        elif kind in {"i", "Header"} and mode == "analytics" and args == "SSLClient.X_AUTHORIZATION":
            pass  # The analytics client calculates this header from the body.
        elif kind in {"q", "Part"} and multipart and java_type == "MultipartBody.Part":
            pass  # PanoramaRepository supplies the file part and filename.
        elif kind in {"y", "Url"} and web_upload:
            pass  # The account and device repositories supply the verified URL.
        else:
            raise ValueError("Special query, header, body or URL parameter")
    if sorted(path_keys) != sorted(re.findall(r'\{([\w]+)\}', path)):
        raise ValueError("Path parameter is missing")
    outer, args = generic(result_type)
    if outer in {"mq0.a", "a", "Completable"}:
        result = "empty"
    elif not args:
        raise ValueError("The app consumes a special response")
    else:
        inner, inner_args = generic(args[0])
        if inner in {"d0", "retrofit2.d0", "Response"} and len(inner_args) == 1:
            inner, inner_args = generic(inner_args[0])
            args[0] = inner + ("<" + ",".join(inner_args) + ">" if inner_args else "")
        if inner in {"CloudResult", "IoTResult"}:
            if mode == "analytics" and not inner_args:
                result = "empty"
            elif (mode != "signed" and not web_upload) or len(inner_args) != 1:
                raise ValueError("Special response envelope")
            else:
                result = index.type(inner_args[0], interface)
        else:
            result = index.type(args[0], interface)
    if mode == "signed" and (verb != "POST" or query or path_keys):
        raise ValueError("Unexpected signed service request")
    request = {"method": verb, "path": path, "service": mode, "pathFields": path_keys,
               "query": query, "result": result, "source": interface.rsplit(".", 1)[-1] + "." + operation}
    if interface.endswith(".ThingApi") and "thingName" in path_keys:
        request["serverByThing"] = True
    if "Authorization-Required:false" in flags:
        request["withoutToken"] = True
    if "x-cipher-suite:2" in flags:
        request["headers"] = {"x-cipher-suite": "2"}
    if input_headers:
        request["inputHeaders"] = input_headers
    if session_token_header:
        request["sessionTokenHeader"] = True
    if mode == "iam" and "nbu-signature-required:true" in flags:
        request["signing"] = "iam"
    if mode == "analytics":
        request["signing"] = "analytics"
    if multipart:
        request["formFile"] = {"part": "file", "filename": "panorama.jpg"} if panorama else {
            "part": "attachment", "filename": "avatar.png", "contentType": "image/png",
        }
    if web_upload:
        request["unwrapCloudResult"] = True
    if query_required:
        request["queryRequired"] = query_required
    if body is not None:
        request["body"] = body
    if mode == "signed" and "token-required:false" in flags:
        request["anonymous"] = True
    return request


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("sources", type=Path)
    cli.add_argument("--out", type=Path, required=True)
    cli.add_argument("--missing", type=Path)
    cli.add_argument("--coverage", type=Path)
    args = cli.parse_args()
    declarations = defaultdict(list)
    _, _, referenced = app_inventory(args.sources, declarations)
    index = ModelIndex(args.sources)
    legacy = legacy_contracts(index)
    routes = {}
    gaps = {}
    covered = re.findall(r'^\| `([^`]+)` \| Cloud \| ([^|]+) \| Yes \|', args.coverage.read_text(), re.M) if args.coverage else []
    already = {operation for operation, command in covered if "app-call run" not in command}
    for row in sorted(declarations):
        if ("Cloud", row) not in referenced or row in already:
            continue
        if row in legacy:
            routes[row] = legacy[row]
            continue
        options = []
        errors = []
        for declaration in declarations[row]:
            try:
                item = get_contract(declaration, index)
            except (ValueError, FileNotFoundError) as error:
                errors.append(str(error))
                continue
            options.append(item)
        if not options:
            gaps[row] = sorted(set(errors))
            continue
        video_v2 = [item for item in options if item["source"].startswith("CloudVideoApiV2.")]
        if video_v2:
            options = video_v2
        if row == "POST /v2/kasa-data-migrations":
            options = [item for item in options if item["source"].endswith(".migrationsDataForKasa")]
        if not options:
            gaps[row] = ["No contract for the app's request variant"]
            continue
        first = options[0]
        kinds = {(item["service"], item["path"], json.dumps(item.get("body")), json.dumps(item["result"]))
                 for item in options}
        if len(kinds) != 1:
            gaps[row] = ["Multiple request shapes or destinations on this route"]
            continue
        queries = defaultdict(set)
        for item in options:
            for key, shape in item["query"].items():
                queries[key].add(json.dumps(shape))
        if any(len(shapes) != 1 and shapes != {'"string"', '["list", "string"]'} for shapes in queries.values()):
            gaps[row] = ["Overloads disagree on query field types"]
            continue
        first["query"] = {key: json.loads(next(iter(shapes))) if len(shapes) == 1 else ["strings", "string"]
                          for key, shapes in queries.items()}
        required = set.intersection(*(set(item.get("queryRequired", [])) for item in options))
        if required:
            first["queryRequired"] = sorted(required)
        else:
            first.pop("queryRequired", None)
        routes[row] = first
    # The file contains only wire names and types. It has no values from a device.
    selected = {}
    def keep(type_value):
        if not isinstance(type_value, list):
            return
        kind, *args = type_value
        if kind == "ref" and args[0] not in selected:
            model = index.models[args[0]]
            selected[args[0]] = model
            if isinstance(model, dict):
                for value in model.values():
                    keep(value)
        elif kind in {"list", "map"}:
            keep(args[0])
    for route in routes.values():
        keep(route.get("body"))
        keep(route["result"])
        for field in route["query"].values():
            keep(field)
    args.out.write_text(json.dumps({"routes": routes, "models": selected}, indent=2, sort_keys=True) + "\n")
    if args.missing:
        args.missing.write_text(json.dumps(gaps, indent=2, sort_keys=True) + "\n")
    print(f"{len(routes)} endpoints with request and response contracts, {len(gaps)} with gaps")
    print(dict(Counter(route["service"] for route in routes.values())))


if __name__ == "__main__":
    main()
