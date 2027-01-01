try {
  var url = $request.url, obj = JSON.parse($response.body);
  if (url.indexOf("appconfig") > -1 && obj.data) {
    $persistentStore.write(JSON.stringify(obj.data.startAdConfig || {}).slice(0, 800), "fhyx-startad");
    delete obj.data.activityConfig;
    obj.data.startAdConfig = {};
  } else if (url.indexOf("checkdata") > -1) { obj.isshow = 0; obj.tjdata = {}; }
  $done({ body: JSON.stringify(obj) });
} catch (e) { $done({}); }
