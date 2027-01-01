try {
  var body = $response.body || "";
  var hits = [];
  var re = /splash|advert|openScreen|startup|launchAd|bootAd|popup|popWindow/gi;
  var m;
  while ((m = re.exec(body)) !== null && hits.length < 10) {
    hits.push(body.slice(Math.max(0, m.index - 30), m.index + 60).replace(/\s+/g, " "));
  }
  if (hits.length) {
    $notification.post("杉果诊断", $request.url.split("?")[0], hits.join("\n"));
  }
} catch (e) {}
$done({});
