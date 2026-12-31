// Muse Surge MCP 网关：只处理 http://muse.surge.local/v1/mcp
// 在手机内部用 $httpAPI 调用 Surge MCP，HTTP API 密钥不出手机。
// 来源限制由模块规则 SRC-IP 负责（只有 Muse 节点能命中 DIRECT，其余 REJECT）。
(function () {
  function reply(status, obj) {
    $done({
      response: {
        status: status,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(obj)
      }
    });
  }
  var body = {};
  try {
    body = $request.body ? JSON.parse($request.body) : {};
  } catch (e) {
    reply(400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    return;
  }
  $httpAPI("POST", "/v1/mcp", body, function (result) {
    if (!result) {
      reply(502, { jsonrpc: "2.0", id: body.id || null, error: { code: -32000, message: "Surge MCP no response" } });
      return;
    }
    reply(200, result);
  });
})();
