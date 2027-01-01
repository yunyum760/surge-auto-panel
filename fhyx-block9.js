try {
  var url = $request.url, obj = JSON.parse($response.body);
  if (url.indexOf("appconfig") > -1 && obj.data) {
    delete obj.data.activityConfig;
    obj.data.startAdConfig = { type: "0", title: "", url: "", img: "" };
  } else if (url.indexOf("checkdata") > -1) { obj.isshow = 0; obj.tjdata = {}; }
  $done({ body: JSON.stringify(obj) });
} catch (e) { $done({}); }
