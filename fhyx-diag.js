try {
  var body = $response.body || "";
  var hits = [];
  var re = /splash|advert|openScreen|startup|launchAd|bootAd|popup|popWindow|开屏/gi;
  var m;
  while ((m = re.exec(body)) !== null && hits.length < 10) {
    hits.push(body.slice(Math.max(0, m.index - 30), m.index + 60).replace(/\s+/g, " "));
  }
  if (hits.length) {
    console.log("凤凰诊断 " + $request.url.split("?")[0] + " :: " + hits.join(" | "));
    $notification.post("凤凰诊断", $request.url.split("?")[0], hits.join("\n"));
  }
} catch (e) { console.log("凤凰诊断错误 " + e); }
$done({});
