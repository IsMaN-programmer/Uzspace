import { useSyncExternalStore } from "react";
import type { Language } from "../shared/online.js";
import type { Candidate } from "../shared/model.js";
import { inBrowser } from "./platform.js";

const entries: Record<string,[string,string]> = {
  "Map":["Карта","Xarita"],"Review Queue":["Очередь проверки","Tekshiruv navbati"],"Review queue":["Очередь проверки","Tekshiruv navbati"],
  "Validation":["Проверка точности","Natijalarni tekshirish"],"Export":["Экспорт","Eksport"],"Online Map":["Онлайн-карта","Onlayn xarita"],
  "Data":["Данные","Ma’lumotlar"],"Dataset":["Набор данных","Ma’lumotlar to‘plami"],"Workspace":["Рабочая область","Ish maydoni"],
  "Open a satellite dataset":["Откройте спутниковые данные","Sun’iy yo‘ldosh ma’lumotlarini oching"],
  "Open ZIP":["Открыть ZIP","ZIP arxivini ochish"],"Open GeoTIFF files":["Выбрать GeoTIFF","GeoTIFF fayllarini tanlash"],
  "Imported scenes":["Загруженные снимки","Yuklangan tasvirlar"],
  "Choose the challenge ZIP, its extracted folder, or two aligned scenes and their quality masks.":["Выберите конкурсный ZIP, распакованную папку или два совмещённых снимка с их масками качества.","Tanlov ZIP arxivini, ochilgan jildni yoki sifat niqoblari bilan moslangan ikki tasvirni tanlang."],
  "Your files are processed in this browser.":["Файлы обрабатываются в вашем браузере.","Fayllar shu brauzerda qayta ishlanadi."],
  "Reference points are available for the official challenge dataset.":["Контрольные точки доступны для официального набора задания.","Nazorat nuqtalari tanlovning rasmiy to‘plamida mavjud."],
  "Choose two GeoTIFF scenes and both matching SCL masks.":["Выберите два снимка GeoTIFF и обе соответствующие маски SCL.","Ikki GeoTIFF tasviri va ularga mos ikki SCL niqobini tanlang."],
  "The four rasters must share an aligned grid.":["Два снимка и две маски должны совпадать по сетке пикселей.","Ikki tasvir va ikki niqob bir xil piksel to‘rida bo‘lishi kerak."],
  "Use aligned 10 m Sentinel-2 GeoTIFFs in EPSG:32642.":["Нужны совмещённые GeoTIFF Sentinel‑2 с шагом 10 м в EPSG:32642.","EPSG:32642 tizimida 10 m Sentinel-2 GeoTIFF tasvirlari kerak."],
  "The dataset exceeds the 320 MB import limit.":["Набор превышает предел импорта 320 МБ.","To‘plam 320 MB yuklash chegarasidan oshdi."],
  "A local guide can explain and summarize your scan.":["Справка объясняет метод и может подвести итог сканирования.","Qo‘llanma usulni tushuntiradi va tekshiruv natijasini qisqacha aytadi."],
  "Language":["Язык","Til"],"Dark theme":["Тёмная тема","Tungi mavzu"],"Light theme":["Светлая тема","Kunduzgi mavzu"],
  "New Tashkent":["Новый Ташкент","Yangi Toshkent"],"New Tashkent pilot":["Полигон Нового Ташкента","Yangi Toshkent sinov hududi"],
  "Run analysis":["Запустить анализ","Tahlilni boshlash"],"Running analysis":["Ход анализа","Tahlil jarayoni"],"Cancel analysis":["Отменить анализ","Tahlilni bekor qilish"],
  "Opening local dataset":["Открываем локальный набор","Mahalliy to‘plam ochilmoqda"],"Dataset unavailable":["Данные недоступны","To‘plam mavjud emas"],
  "Imagery unavailable":["Снимки недоступны","Tasvirlar mavjud emas"],"Preparing imagery":["Подготовка снимков","Tasvirlar tayyorlanmoqda"],
  "Analysis running":["Идёт анализ","Tahlil bajarilmoqda"],"Analysis failed":["Ошибка анализа","Tahlilda xato"],
  "Loading results":["Загружаем результаты","Natijalar yuklanmoqda"],"Analysis complete":["Анализ завершён","Tahlil yakunlandi"],"Dataset ready":["Данные готовы","To‘plam tayyor"],
  "Reading local dataset":["Чтение снимков","Tasvirlar o‘qilmoqda"],"Comparing images":["Сравнение снимков","Tasvirlar solishtirilmoqda"],
  "Grouping candidate sites":["Построение контуров","Konturlar tuzilmoqda"],"Checking reference points":["Сверка с контрольными точками","Nazorat nuqtalari tekshirilmoqda"],"Saving results":["Сохранение результатов","Natijalar saqlanmoqda"],
  "Layers":["Слои","Qatlamlar"],"Pilot boundary":["Граница исследования","Hudud chegarasi"],"Candidate sites":["Участки для проверки","Tekshiriladigan joylar"],
  "Buildings":["Здания","Binolar"],"Roads":["Дороги","Yo‘llar"],"Imagery":["Снимки","Tasvirlar"],"Hide likely field changes":["Скрыть изменения на полях","Dalalardagi o‘zgarishlarni yashirish"],
  "Show the full analysis area":["Показать всю территорию исследования","Butun tadqiqot hududini ko‘rsatish"],"Satellite comparison map":["Сравнение спутниковых снимков","Sun’iy yo‘ldosh tasvirlarini solishtirish"],
  "Before":["До","Avval"],"After":["После","Keyin"],"Compare":["Сравнить","Solishtirish"],"Before and after divider":["Разделитель снимков","Tasvirlarni ajratuvchi chiziq"],
  "Zoom in":["Приблизить","Yaqinlashtirish"],"Zoom out":["Отдалить","Uzoqlashtirish"],"Reset map view":["Вернуть исходный вид","Dastlabki ko‘rinishga qaytish"],
  "Show full pilot boundary":["Показать всю границу","Butun chegarani ko‘rsatish"],"Local imagery":["Локальные снимки","Mahalliy tasvirlar"],
  "before satellite image":["Спутниковый снимок до","Avvalgi sun’iy yo‘ldosh tasviri"],"after satellite image":["Спутниковый снимок после","Keyingi sun’iy yo‘ldosh tasviri"],
  "Site details":["Карточка участка","Joy tafsilotlari"],"Area":["Площадь","Maydon"],"Priority":["Приоритет","Ustuvorlik"],"Location":["Координаты","Koordinatalar"],
  "Requires review":["Требует проверки","Tekshirish kerak"],"Priority reason":["Основание приоритета","Ustuvorlik sababi"],"Evidence note":["Признаки на снимках","Tasvirdagi belgilar"],
  "Open in review queue":["В очередь проверки","Tekshiruv navbatida ochish"],"Locate on map":["Показать на карте","Xaritada ko‘rsatish"],"Open on map":["Открыть на карте","Xaritada ochish"],
  "Search by site ID":["Поиск по коду участка","Joy kodi bo‘yicha qidirish"],"Sort sites":["Сортировка участков","Joylarni saralash"],"Largest area":["По площади","Eng katta maydon"],
  "Site ID":["Код участка","Joy kodi"],"Status":["Статус","Holat"],"No sites match the search":["Участки не найдены","Mos joy topilmadi"],
  "Previous page":["Предыдущая страница","Oldingi sahifa"],"Next page":["Следующая страница","Keyingi sahifa"],"of":["из","/"],
  "Priority sites compared with 26 image-based reference points.":["Сверка экспортируемых участков с 26 контрольными точками по снимкам.","Eksportdagi joylar tasvirlar asosida belgilangan 26 ta nazorat nuqtasi bilan tekshiriladi."],
  "Supported detection":["Изменение найдено","O‘zgarish topildi"],"False positive":["Ложное срабатывание","Xato belgilangan"],"Missed change":["Пропущенное изменение","O‘zgarish o‘tkazib yuborilgan"],
  "Correctly unchanged":["Верно без изменений","O‘zgarish yo‘qligi tasdiqlandi"],"Uncertain case":["Неоднозначный случай","Noaniq holat"],
  "Supported detections":["Подтверждённые находки","Tasdiqlangan topilmalar"],"False positives":["Ложные срабатывания","Xato belgilar"],"Missed changes":["Пропущенные изменения","O‘tkazib yuborilganlar"],"Uncertain cases":["Неоднозначные случаи","Noaniq holatlar"],
  "Point ID":["Код точки","Nuqta kodi"],"Reference label":["Эталонная метка","Etalon belgisi"],"Model output":["Решение алгоритма","Algoritm natijasi"],"Category":["Категория","Toifa"],
  "Flagged":["Отмечено","Belgilangan"],"Not flagged":["Не отмечено","Belgilanmagan"],"No points in this category":["В этой категории нет точек","Bu toifada nuqtalar yo‘q"],
  "Matching distance 10 m":["Допуск совпадения 10 м","Moslik masofasi 10 m"],"points":["точек","ta nuqta"],"Point details":["Карточка точки","Nuqta tafsilotlari"],
  "Reference":["Эталон","Etalon"],"construction change":["Строительное изменение","Qurilishga oid o‘zgarish"],"unchanged":["Без изменений","O‘zgarishsiz"],"uncertain":["Неопределённо","Noaniq"],
  "Candidate counts, area and diagnostic totals":["Количество участков, площадь и итоги проверки","Joylar soni, maydon va tekshiruv natijalari"],
  "One row per reference point":["Одна строка на контрольную точку","Har bir nazorat nuqtasi uchun bitta qator"],
  "All candidate sites in WGS 84":["Все участки в WGS 84","Barcha joylar WGS 84 tizimida"],"Candidate polygons in EPSG:32642":["Контуры участков в EPSG:32642","Konturlar EPSG:32642 tizimida"],
  "Exporting…":["Идёт экспорт…","Eksport qilinmoqda…"],"Export all":["Экспортировать всё","Barchasini eksport qilish"],"Total area":["Общая площадь","Jami maydon"],
  "Total hectares":["Площадь в гектарах","Gektardagi maydon"],"File":["Файл","Fayl"],"Contents":["Содержимое","Tarkib"],"Export complete":["Экспорт завершён","Eksport yakunlandi"],
  "Open folder":["Открыть папку","Jildni ochish"],"Open dataset folder":["Открыть папку данных","Ma’lumotlar jildini ochish"],"Source":["Источник","Manba"],"Pixel size":["Размер пикселя","Piksel o‘lchami"],
  "Run analysis to compare the two images and mark areas that changed. Open Review Queue to inspect the results.":["Запустите анализ двух снимков. Найденные участки появятся на карте и в очереди проверки.","Ikki tasvir tahlilini boshlang. Topilgan joylar xaritada va tekshiruv navbatida ko‘rinadi."],
  "Preparing the local before and after views.":["Подготавливаем снимки для сравнения.","Solishtirish uchun tasvirlar tayyorlanmoqda."],
  "Select data folder":["Выбрать папку данных","Ma’lumotlar jildini tanlash"],"Opening folder…":["Открываем папку…","Jild ochilmoqda…"],
  "Complete an analysis to see candidate sites.":["Запустите анализ, чтобы получить список участков.","Joylar ro‘yxatini olish uchun tahlilni bajaring."],
  "Complete an analysis to check all 26 reference points.":["Запустите анализ для сверки по 26 контрольным точкам.","26 nazorat nuqtasini tekshirish uchun tahlilni bajaring."],
  "Complete an analysis to export the review queue and diagnostics.":["Запустите анализ для экспорта очереди и результатов проверки.","Navbat va tekshiruv natijalarini eksport qilish uchun tahlilni bajaring."],
  "Open the map to continue":["Откройте карту","Xaritani oching"],"Image-based reference labels":["Эталонные метки по снимкам","Tasvirlar asosidagi etalon belgilar"],
  "Local workspace":["Локальная рабочая область","Mahalliy ish maydoni"],"candidate sites":["участков для проверки","ta tekshiriladigan joy"],"priority sites":["участков для проверки","ta tekshiriladigan joy"],
  "0 candidate sites":["Участков для проверки нет","Tekshiriladigan joy topilmadi"],"No change clusters met the 1,000 m² minimum.":["Нет подходящих изменений площадью от 1 000 м².","1 000 m² dan katta mos o‘zgarishlar topilmadi."],
  "Pilot":["Территория","Hudud"],"First scene":["Первый снимок","Birinchi tasvir"],"Second scene":["Второй снимок","Ikkinchi tasvir"],"Grid":["Сетка","To‘r"],"Close":["Закрыть","Yopish"],
  "10 m":["10 м","10 m"],"10 m · EPSG:32642":["10 м · EPSG:32642","10 m · EPSG:32642"],
  "Data sources":["Источники данных","Ma’lumot manbalari"],"Local data pack":["Локальный набор данных","Mahalliy ma’lumotlar to‘plami"],
  "Select the unpacked folder containing 01_aoi and 02_sentinel2.":["Выберите распакованную папку с каталогами 01_aoi и 02_sentinel2.","01_aoi va 02_sentinel2 kataloglari bor ochilgan jildni tanlang."],
  "Eight development points. Validation uses 26 image-based references.":["Для разработки использованы 8 точек. Для проверки — 26 независимых от настройки меток по снимкам.","Ishlab chiqishda 8 nuqta ishlatildi. Tekshiruvda sozlashda ishlatilmagan 26 ta tasvirga asoslangan nuqta qo‘llanadi."],
  "Study area":["Территория исследования","Tadqiqot hududi"],"Other area on Online Map":["Выбрать другой участок онлайн","Boshqa hududni onlayn tanlash"],
  "Acquisitions":["Даты съёмки","Tasvir sanalari"],"Choose dates online":["Выбрать другие даты онлайн","Boshqa sanalarni onlayn tanlash"],
  "Online imagery":["Спутниковая онлайн-карта","Onlayn sun’iy yo‘ldosh xaritasi"],
  "Select area":["Выделить участок","Hududni belgilash"],"Drag a rectangle on the map":["Протяните прямоугольник на карте","Xaritada to‘rtburchak chizing"],
  "Use map centre":["Участок в центре карты","Xarita markazidan tanlash"],"Selected area":["Выбранный участок","Tanlangan hudud"],
  "Coordinates":["Координаты","Koordinatalar"],"Search by coordinates":["Поиск по координатам","Koordinatalar bo‘yicha qidirish"],
  "Find":["Найти","Topish"],"Selection boundary":["Граница участка","Hudud chegarasi"],
  "OpenStreetMap layers could not load.":["Слои OpenStreetMap не загрузились.","OpenStreetMap qatlamlari yuklanmadi."],
  "Retry":["Повторить","Qayta urinish"],
  "Enter latitude (−79 to 83), then longitude (−180 to 180).":["Введите широту от −79 до 83, затем долготу от −180 до 180.","Avval −79 dan 83 gacha kenglikni, keyin −180 dan 180 gacha uzunlikni kiriting."],
  "Scan area":["Сканировать участок","Hududni tekshirish"],"Scan results":["Результаты сканирования","Tekshiruv natijalari"],"Scanning…":["Сканирование…","Tekshirilmoqda…"],
  "Date window":["Поиск съёмок в пределах ±5 дней. Стороны участка от 100 м до 5 км.","Tasvirlar ±5 kun doirasida izlanadi. Hudud tomonlari 100 m dan 5 km gacha."],
  "Scan":["Сканирование","Tekshiruv"],"Map assistant":["Помощник карты","Xarita yordamchisi"],"Assistant":["Помощник","Yordamchi"],"Local guide":["Локальная справка","Mahalliy qo‘llanma"],
  "Connect AI":["Подключить ИИ","SIni ulash"],"AI connected":["ИИ подключён","SI ulangan"],"OpenAI API key":["Ключ OpenAI API","OpenAI API kaliti"],
  "Session key help":["Ключ хранится в памяти до закрытия приложения. В OpenAI отправляются текст чата и сводка выбранного сканирования.","Kalit ilova yopilguncha xotirada saqlanadi. Chat matni va tanlangan tekshiruv xulosasi OpenAI’ga yuboriladi."],
  "Connect":["Подключить","Ulash"],"Disconnect":["Отключить","Uzish"],"Send":["Отправить","Yuborish"],"Ask a question":["Задайте вопрос","Savol yozing"],
  "How do I scan an area?":["Как просканировать участок?","Hududni qanday tekshiraman?"],"Explain detection":["Как находятся изменения?","O‘zgarishlar qanday aniqlanadi?"],"Summarize results":["Разобрать результат","Natijani tushuntiring"],
  "Measured coverage":["Пригодная территория","Yaroqli qoplama"],"Actual acquisitions":["Фактические даты съёмки","Haqiqiy tasvir sanalari"],
  "Save GeoJSON":["Сохранить GeoJSON","GeoJSON saqlash"],"Cancel":["Отмена","Bekor qilish"],"Retry tiles":["Загрузить карту снова","Xaritani qayta yuklash"],
  "Tile error":["Часть карты не загрузилась. Проверьте интернет и повторите.","Xaritaning bir qismi yuklanmadi. Internetni tekshirib, qayta urining."],
  "No candidates in this area":["На участке нет подходящих изменений","Bu hududda mos o‘zgarishlar topilmadi"],"You":["Вы","Siz"],
  "Searching the satellite catalog":["Поиск сцен Sentinel‑2","Sentinel‑2 tasvirlari qidirilmoqda"],"Checking cloud masks":["Проверка масок облачности","Bulut niqoblari tekshirilmoqda"],
  "Reading spectral bands":["Загрузка спектральных каналов","Spektral kanallar yuklanmoqda"],"Tracing changes":["Построение контуров","O‘zgarish konturlari tuzilmoqda"],
  "Choose valid dates and a rectangle 100 m–5 km per side.":["Выберите две даты по порядку и участок со сторонами от 100 м до 5 км.","Ikki sanani tartib bilan va tomonlari 100 m dan 5 km gacha hududni tanlang."],
  "No matching pair covers the area within five days. Try other dates or a smaller area.":["В пределах пяти дней нет пары снимков, покрывающих участок. Измените даты или уменьшите участок.","Besh kun oralig‘ida hududni qoplaydigan juft tasvir yo‘q. Sanalarni o‘zgartiring yoki hududni kichraytiring."],
  "Less than 60% usable land on the available pairs. Try other dates.":["На доступных парах пригодно менее 60% территории. Выберите другие даты.","Mavjud juftliklarda yaroqli yer 60% dan kam. Boshqa sanalarni tanlang."],
  "Satellite service unavailable. Check the internet and retry.":["Сервис спутниковых данных недоступен. Проверьте интернет и повторите.","Sun’iy yo‘ldosh xizmati mavjud emas. Internetni tekshirib, qayta urining."],
  "Check your OpenAI API key and access.":["Проверьте ключ OpenAI API и доступ к модели.","OpenAI API kaliti va modelga ruxsatni tekshiring."],
  "OpenAI quota or rate limit reached.":["Достигнут лимит запросов или средств OpenAI.","OpenAI so‘rov yoki mablag‘ chegarasiga yetildi."],
  "AI service unavailable. Please retry.":["Сервис ИИ недоступен. Повторите попытку.","SI xizmati mavjud emas. Qayta urining."],
  "After scanning, drag the divider to compare the two acquisitions.":["После сканирования перетащите разделитель, чтобы сравнить два снимка.","Tekshiruvdan so‘ng ikkita tasvirni solishtirish uchun ajratgichni suring."],
  "A local guide answers common questions. Connect AI for a conversation about your scan.":["Локальная справка отвечает на типовые вопросы. Подключите ИИ для свободного диалога о сканировании.","Mahalliy qo‘llanma odatiy savollarga javob beradi. Tekshiruv haqida erkin suhbat uchun SIni ulang."],
  "Local pilot":["Локальный полигон","Mahalliy hudud"],"Folder":["Папка","Jild"],"Details":["Подробнее","Tafsilotlar"],
  "Select the unpacked New Tashkent data pack containing 01_aoi and 02_sentinel2.":["Выберите распакованную папку Нового Ташкента с каталогами 01_aoi и 02_sentinel2.","01_aoi va 02_sentinel2 kataloglari bo‘lgan ochilgan Yangi Toshkent jildini tanlang."],
  "Required file missing or unreadable":["Файл отсутствует или недоступен","Kerakli fayl yo‘q yoki o‘qib bo‘lmaydi"],
  "Wait for the current task to finish.":["Дождитесь окончания текущей операции.","Joriy amal tugashini kuting."],
  "Unexpected Sentinel-2 raster encoding.":["Формат растра Sentinel‑2 не поддерживается.","Sentinel‑2 rastrining formati qo‘llab-quvvatlanmaydi."],
  "Expected the official 10 m New Tashkent grid in EPSG:32642.":["Нужна сетка Нового Ташкента с пикселем 10 м в EPSG:32642.","Yangi Toshkentning EPSG:32642 tizimidagi 10 m to‘ri kerak."],
  "The two Sentinel-2 periods and their quality masks must use the same 10 m UTM grid.":["Оба снимка и их маски должны совпадать по 10-метровой сетке UTM.","Ikkala tasvir va sifat niqoblari bir xil 10 m UTM to‘rida bo‘lishi kerak."],
  "Missing pilot boundary polygon.":["Отсутствует полигон территории исследования.","Tadqiqot hududi poligoni yo‘q."],
  "Run the analysis before exporting results.":["Сначала запустите анализ.","Avval tahlilni bajaring."],
  "Field context":["Вероятные сельхозизменения","Ehtimoliy dala o‘zgarishlari"],"km":["км","km"],"km²":["км²","km²"],"m":["м","m"],"m²":["м²","m²"],"ha":["га","ga"]
};
export const languageNames={en:"English",ru:"Русский",uz:"O‘zbekcha"} as const;
export type Preferences={lang:Language;theme:"light"|"dark"};
const browserLocale=navigator.language.slice(0,2);
let prefs:Preferences={lang:browserLocale==="ru"||browserLocale==="uz"?browserLocale:"en",theme:matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"};
const listeners=new Set<()=>void>();
function changed(){document.documentElement.lang=prefs.lang;document.documentElement.dataset.theme=prefs.theme;
  document.title="LandWatch — "+t("New Tashkent");for(const f of listeners)f();}
export function t(value:string):string {return prefs.lang==="en"?value:entries[value]?.[prefs.lang==="ru"?0:1]??value;}
export function locale(){return ({en:"en-GB",ru:"ru-RU",uz:"uz-Latn-UZ"})[prefs.lang];}
export function usePreferences(){return useSyncExternalStore(handler=>{listeners.add(handler);return()=>listeners.delete(handler);},()=>prefs);}
let saving=Promise.resolve();
export function setPreferences(patch:Partial<Preferences>){prefs={...prefs,...patch};changed();
  const body=JSON.stringify(prefs);
  if(inBrowser){ try { localStorage.setItem("landwatch.preferences", body); } catch {} return; }
  saving=saving.then(async()=>{await fetch("/api/preferences",{method:"PUT",headers:{"Content-Type":"application/json"},body});}).catch(()=>{});}
export async function loadPreferences(){
  try {
    const response = inBrowser ? undefined : await fetch("/api/preferences");
    const stored = inBrowser ? localStorage.getItem("landwatch.preferences") : null;
    const p: Partial<Preferences> = stored ? JSON.parse(stored) : response?.ok ? await response.json() : {};
    if(p.lang&&p.lang in languageNames)prefs.lang=p.lang;
    if(p.theme==="light"||p.theme==="dark")prefs.theme=p.theme;
  } finally{changed();}
}
export function siteText(site:Candidate,details=false){
  const m=site.measurements;if(prefs.lang==="en"||!m)return details?site.evidence:site.priorityReason;
  const fmt=(v:number)=>new Intl.NumberFormat(locale(),{minimumFractionDigits:3,maximumFractionDigits:3,signDisplay:"always"}).format(v);
  const ru=prefs.lang==="ru",area=site.areaM2.toLocaleString(locale());
  if(details)return "ΔNDVI "+fmt(m.vegetation)+" · ΔNDBI "+fmt(m.swir)+" · "+(ru?"Δяркость ":"Δyorqinlik ")+fmt(m.brightness)+
    (m.crop===null?"":(ru?". Исходная доля пашни ":". Boshlang‘ich ekin maydoni ")+m.crop+"%")+".";
  if(m.signal==="clearing")return ru?"Площадь "+area+" м². Изменение NDVI "+fmt(m.vegetation)+", яркости "+fmt(m.brightness)+".":"Maydon "+area+" m². NDVI o‘zgarishi "+fmt(m.vegetation)+", yorqinlik "+fmt(m.brightness)+".";
  return (ru?"Изменение поверхности на ":"Sirt o‘zgarishi ")+area+" "+t("m²")+". ΔNDBI "+fmt(m.swir)+" · "+(ru?"Δяркость ":"Δyorqinlik ")+fmt(m.brightness)+".";
}
export function onlineError(code:string){return t(({selection:"Choose valid dates and a rectangle 100 m–5 km per side.","no-scenes":"No matching pair covers the area within five days. Try other dates or a smaller area.",clouds:"Less than 60% usable land on the available pairs. Try other dates.",
  "ai-key":"Check your OpenAI API key and access.","ai-quota":"OpenAI quota or rate limit reached.","ai-network":"AI service unavailable. Please retry."} as Record<string,string>)[code]??"Satellite service unavailable. Check the internet and retry.");}
