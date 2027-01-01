console.log("凤凰开屏拦截命中: " + $request.url.split("?")[0]);
var body = $response.body || "{}";
try {
  var obj = JSON.parse(body);
  if (obj && typeof obj === "object") {
    if ("data" in obj) obj.data = Array.isArray(obj.data) ? [] : {};
    if ("result" in obj) obj.result = Array.isArray(obj.result) ? [] : {};
    body = JSON.stringify(obj);
  }
} catch (e) { body = "{}"; }
$done({ body: body });
