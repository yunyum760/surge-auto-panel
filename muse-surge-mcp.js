// Muse Surge MCP 接入状态面板
// 只读探测本机 HTTP API 是否在监听、MCP 是否开启（无密钥监听时 /v1/outbound 可直接返回）。
$httpClient.get({ url: "http://127.0.0.1:6171/v1/outbound", timeout: 5 }, (error, response, data) => {
  if (error) {
    $done({
      title: "Muse MCP",
      content: "本机 6171 未响应：" + error,
      icon: "antenna.radiowaves.left.and.right.slash",
      "icon-color": "#FF3B30"
    });
    return;
  }
  const status = response ? response.status : 0;
  if (status === 200) {
    let mode = "";
    try { mode = JSON.parse(data).mode || ""; } catch (e) {}
    $done({
      title: "Muse MCP",
      content: "本机 API 正常" + (mode ? "（出站模式 " + mode + "）" : "") + "，等 Muse 经 Tailscale 连入",
      icon: "antenna.radiowaves.left.and.right",
      "icon-color": "#34C759"
    });
  } else if (status === 401 || status === 403) {
    $done({
      title: "Muse MCP",
      content: "API 在监听但要求密钥（" + status + "），无密钥直连不成立",
      icon: "lock.fill",
      "icon-color": "#FF9500"
    });
  } else {
    $done({
      title: "Muse MCP",
      content: "本机 API 返回 " + status,
      icon: "exclamationmark.triangle.fill",
      "icon-color": "#FF9500"
    });
  }
});
