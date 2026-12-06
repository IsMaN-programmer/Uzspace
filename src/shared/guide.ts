import type { Language, OnlineResult } from "./online.js";

const guidance = {
  en: { scan:"Choose an area 100 m to 5 km across, set two dates and press Scan area. LandWatch looks up actual Sentinel-2 acquisitions within five days, checks cloud masks and reads the spectral bands.",
    method:"The detector looks for connected changes in vegetation, infrared reflectance and brightness. A site must cover at least 1,000 m². Harvest, shadows and earthworks can look similar. Compare both dates and confirm with independent evidence.",
    results:"Scan a selected area first. I can then report the acquisition dates, usable coverage and number of candidate sites.",
    report:"Acquisitions {a} and {b}. Usable land {q}%. Found {n} sites covering {ha} ha. Each requires review.",
    guide:"I can explain how to select an area, how changes are detected, or summarize your last scan. Connect an OpenAI API key for open-ended questions." },
  ru: { scan:"Выберите участок шириной и высотой от 100 м до 5 км, укажите две даты и нажмите «Сканировать участок». Программа найдёт реальные съёмки Sentinel‑2 в пределах пяти дней, проверит маски облаков и прочитает спектральные каналы.",
    method:"Алгоритм ищет соседние пиксели с изменением растительности, отражения в инфракрасном диапазоне и яркости. Минимальная площадь участка — 1 000 м². Уборка урожая, тени и земляные работы могут выглядеть похоже. Сравните оба снимка и проверьте участок по независимым данным.",
    results:"Сначала просканируйте выбранный участок. Тогда я смогу назвать даты съёмки, долю пригодных пикселей и количество найденных мест.",
    report:"Даты съёмки — {a} и {b}. Пригодно для сравнения {q}% территории. Найдено участков: {n}, их площадь {ha} га. Каждый требует проверки.",
    guide:"Могу подсказать, как выделить участок, объяснить поиск изменений и разобрать результат сканирования. Для произвольных вопросов подключите ключ OpenAI API." },
  uz: { scan:"Eni va bo‘yi 100 m dan 5 km gacha bo‘lgan hududni belgilang, ikki sanani tanlang va «Hududni tekshirish» tugmasini bosing. LandWatch besh kunlik oraliqdan Sentinel‑2 tasvirlarini topadi, bulut niqobini tekshiradi va spektral kanallarni o‘qiydi.",
    method:"Algoritm o‘simlik qoplami, infraqizil qaytish va yorqinlik o‘zgargan yonma-yon piksellarni qidiradi. Minimal maydon 1 000 m². Hosil yig‘imi, soya va yer ishlari o‘xshash ko‘rinishi mumkin. Ikkala tasvirni solishtiring va mustaqil manbadan tekshiring.",
    results:"Avval tanlangan hududni tekshiring. Keyin tasvir sanalari, yaroqli qoplama va topilgan joylar sonini ko‘rsata olaman.",
    report:"Tasvir sanalari {a} va {b}. Taqqoslashga yaroqli hudud {q}%. {n} ta joy topildi, jami {ha} ga. Har birini tekshirish kerak.",
    guide:"Hudud tanlash, o‘zgarishlarni aniqlash yoki oxirgi tekshiruv natijalarini tushuntira olaman. Boshqa savollar uchun OpenAI API kalitini ulang." }
};
export function guide(lang:Language, question:string, result:OnlineResult|null) {
  const t=guidance[lang], q=question.toLowerCase();
  if (/result|summar|итог|результ|сколько|natija|qancha|summary/.test(q)) {
    if(!result)return t.results;
    return t.report.replace("{a}",result.dates[0]).replace("{b}",result.dates[1])
      .replace("{q}",Math.round(100*result.usable).toString()).replace("{n}",String(result.sites.length))
      .replace("{ha}",(result.sites.reduce((a,s)=>a+s.areaM2,0)/10000).toLocaleString(lang,{maximumFractionDigits:2}));
  }
  if (/detect|chang|algorithm|field|crop|стро|алгоритм|измен|пол[ея]|аниқ|algoritm|o.zgar|aniq|dala/.test(q))return t.method;
  if (/select|area|scan|дат|скан|участ|выдел|tanla|hudud|tekshir|sana/.test(q))return t.scan;
  return t.guide;
}
