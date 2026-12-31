// Muse Surge MCP 状态面板：用内部 $httpAPI 探测 MCP 是否开启。
$httpAPI("POST", "/v1/mcp", { jsonrpc: "2.0", id: 1, method: "ping", params: {} }, function (result) {
  if (result && (result.result !== undefined || result.error)) {
    var locked = result.error && /403|locked|subscription/i.test(JSON.stringify(result.error));
    $done({
      title: "Muse MCP",
      content: locked ? "MCP 被订阅锁定（403），需功能订阅" : "MCP 网关就绪，等 Muse 经 Tailscale 连入",
      icon: locked ? "lock.fill" : "antenna.radiowaves.left.and.right",
      "icon-color": locked ? "#FF9500" : "#34C759"
    });
  } else {
    $done({
      title: "Muse MCP",
      content: "MCP 无响应，检查模块是否启用并重启 Surge",
      icon: "antenna.radiowaves.left.and.right.slash",
      "icon-color": "#FF3B30"
    });
  }
});
