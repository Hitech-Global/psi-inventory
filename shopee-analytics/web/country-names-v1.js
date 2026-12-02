/**
 * The name of each country the shops trade in.
 *
 * ★ 为什么要这张表：
 *   店铺表里有两列 —— country_code（ID、MY、TH）和 country_name（Indonesia）。
 *   同步时有时带全名、有时不带，写入那一句又是「以新值为准」，
 *   所以不带的时候就把已有的全名清成了空。页面再把空值回落到代码，
 *   同一个国家于是出现了两种写法：Indonesia 和 ID 并排。
 *
 *   代码是权威，名字由这里补上 —— 页面于是只有一种写法。
 *   后端 src/country-names.js 是同一份表的另一面。
 */
(function () {
  const COUNTRY_NAMES = Object.freeze({
    ID: '印度尼西亚',
    MY: '马来西亚',
    TH: '泰国',
    PH: '菲律宾',
    SG: '新加坡',
    VN: '越南',
    TW: '中国台湾',
    BR: '巴西',
    MX: '墨西哥',
  });

  /**
   * The name of a country, from its code.
   *
   * 一个我们还不认识的代码，宁可用它自己的名字显示，也不要显示成空白。
   */
  function countryLabel(code, fallback) {
    const key = String(code || '').trim().toUpperCase();
    if (!key) return String(fallback || '').trim();
    const known = COUNTRY_NAMES[key];
    if (known) return known;
    return String(fallback || '').trim() || key;
  }

  window.CountryNames = { COUNTRY_NAMES, countryLabel };
  // ★ 也挂一个全局的。
  //   app.js 里是直接写 countryLabel(...) 调的 —— 只挂在 CountryNames
  //   下面的话，那个名字并不存在，一跑就是 "countryLabel is not defined"，
  //   渲染整个中断，表格就停在「读取中」。
  window.countryLabel = countryLabel;
})();
