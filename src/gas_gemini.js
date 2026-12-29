/**
 * Gemini API を呼ぶ（GAS）。送る形と返事の読み取りは core_schema.js。
 * API キーは、設定した本人だけが読める「ユーザーのプロパティ」にしまう（シートには書かない）。
 */
var YGemini = (function () {
  var KEY_NAME = 'GEMINI_API_KEY';

  function apiKey() { return PropertiesService.getUserProperties().getProperty(KEY_NAME); }
  function setApiKey(k) { PropertiesService.getUserProperties().setProperty(KEY_NAME, String(k).trim()); }

  function call(prompt, schemaObj, model) {
    var key = apiKey();
    if (!key) return { ok: false, error: 'key', message: 'AI のキーが入っていません（メニューの初期設定で入れてください）', stop: true };
    var req = YSchema.buildRequest(model, prompt, schemaObj, 'minimal');
    var params = {
      method: 'post',
      contentType: 'application/json',
      headers: YSchema.headers(key),
      payload: JSON.stringify(req),
      muteHttpExceptions: true
    };
    var res = null;
    for (var attempt = 0; attempt < 2; attempt++) {
      try {
        var r = UrlFetchApp.fetch(YSchema.ENDPOINT, params);
        res = YSchema.parseResponse(r.getResponseCode(), r.getContentText());
      } catch (e) {
        res = { ok: false, error: 'network', message: 'AI につながりません（' + e.message + '）', retry: true };
      }
      if (res.ok || !res.retry) break;
      Utilities.sleep(2000);
    }
    return res;
  }

  /** 1通を読む。設定で「2回読んで見比べる」なら2回 */
  function readMail(mail, rooms, settings) {
    var prompt = YSchema.buildPrompt(mail, rooms, { innName: settings.innName, officialFormIsBooking: settings.officialFormIsBooking });
    var schemaObj = YSchema.schema(rooms.map(function (r) { return r.id; }));
    var reads = [call(prompt, schemaObj, settings.model)];
    if (reads[0].ok && settings.readTwice) reads.push(call(prompt, schemaObj, settings.model));
    return reads;
  }

  /** 初期設定で、キーとモデル名が使えるかを1回だけ確かめる */
  function ping(settings) {
    var schemaObj = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] };
    var r = call('次の JSON を返してください: {"ok": true}', schemaObj, settings.model);
    return r.ok ? { ok: true, message: 'AI につながりました（' + settings.model + '）' } : { ok: false, message: r.message };
  }

  return { call: call, readMail: readMail, ping: ping, apiKey: apiKey, setApiKey: setApiKey };
})();
