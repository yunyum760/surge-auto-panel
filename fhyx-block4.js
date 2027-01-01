try {
  var url = $request.url, body = $response.body || "";
  if (url.indexOf("appconfig") > -1) {
    var obj = JSON.parse(body);
    if (obj && obj.data) delete obj.data.activityConfig;
    $done({ body: JSON.stringify(obj) });
  } else {
    var prev = $persistentStore.read("fhyx-all") || "";
    var line = url.split("?")[0] + " len=" + body.length + " " + body.slice(0, 200).replace(/\n/g, " ");
    $persistentStore.write((prev + "\n" + line).slice(-6000), "fhyx-all");
    $done({});
  }
} catch (e) { $done({}); }
