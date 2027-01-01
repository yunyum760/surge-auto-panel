try {
  var url = $request.url;
  var body = $response.body || "";
  if (url.indexOf("appconfig") > -1) {
    var obj = JSON.parse(body);
    if (obj && obj.data) delete obj.data.activityConfig;
    $done({ body: JSON.stringify(obj) });
  } else {
    var key = url.indexOf("config.xml") > -1 ? "fhyx-xml" : "fhyx-open";
    $persistentStore.write(url.split("?")[0] + " len=" + body.length + " " + body.slice(0, 500), key);
    $done({});
  }
} catch (e) { $done({}); }
