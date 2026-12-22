// Расчёт стоимости печати — одна формула для ползунков на сайте и для нейросети на сервере
// (server/index.mjs импортирует этот же файл), чтобы цифры везде совпадали.
//
// Стоимость заказа:
//   пластик  = объём × доля заполненного объёма × плотность × цена за грамм × штук
//   время    = граммы ÷ скорость печати × множитель слоя (+ немного на запуск каждой детали)
//   работа   = часы × ставка принтера × штук × скидка за партию (несколько деталей печатаются за один раз)
//   итого    = подготовка (один раз на заказ) + пластик + работа (+ моделирование по фото), не меньше минимума
// Все ставки — в public/config.js (PRICING, MATERIALS, LAYERS, INFILL).

export const DEFAULT_INFILL = [
  { id: 10, name: '10%', note: 'лёгкая, для макетов', cost: 1, strength: 1, hint: 'Внутри почти пусто: легко и дёшево. Для макетов и декора без нагрузки.' },
  { id: 20, name: '20%', note: 'стандарт', cost: 2, strength: 2, hint: 'Стандарт: достаточно прочно для большинства деталей.' },
  { id: 40, name: '40%', note: 'прочная', cost: 2, strength: 3, hint: 'Плотнее внутри: выдерживает нагрузку, но уходит больше пластика.' },
  { id: 100, name: '100%', note: 'сплошная, максимум прочности', cost: 3, strength: 3, hint: 'Сплошная деталь: максимум прочности и веса, самая дорогая по пластику.' },
]

// готовые варианты, которые предлагает чат и кнопки расчёта
export const PRESETS = [
  { id: 'eco', name: 'Эконом', material: 'pla', layer: '0.28', infill: 10, why: 'дешевле и быстрее всего; для макетов, прототипов и декора' },
  { id: 'opt', name: 'Оптимальный', material: 'petg', layer: '0.2', infill: 20, why: 'баланс цены и прочности; подходит для большинства деталей' },
  { id: 'pro', name: 'Прочный', material: 'abs', layer: '0.2', infill: 40, why: 'держит нагрузку и нагрев; для корпусов, креплений и механики' },
];

const round10 = (n) => Math.round(n / 10) * 10;

// скидка на машинное время за партию: чем больше одинаковых деталей, тем плотнее они ложатся на стол
export function batchFactor(pricing, qty) {
  let k = 1;
  for (const step of pricing.batch || []) if (qty >= step.from) k = step.k;
  return k;
}

/**
 * @param cfg  { MATERIALS, LAYERS, PRICING }
 * @param p    { volume (см³), material (id), layer (id), infill (%), qty, photo (нужно моделирование по фото) }
 */
export function estimate(cfg, p) {
  const { MATERIALS, LAYERS, PRICING } = cfg;
  const material = MATERIALS.find((m) => m.id === p.material) || MATERIALS[0];
  const layer = LAYERS.find((l) => l.id === String(p.layer)) || LAYERS[1];
  const infill = Math.min(100, Math.max(0, Number(p.infill ?? 20)));
  const qty = Math.min(500, Math.max(1, Math.round(Number(p.qty) || 1)));
  const volume = Math.max(0.1, Number(p.volume) || 0);

  const shell = PRICING.shell ?? 0.3;                         // стенки, крыша и дно есть при любом заполнении
  const filled = shell + (1 - shell) * (infill / 100);
  const grams1 = volume * filled * material.density;
  const hours1 = (grams1 / PRICING.gramsPerHour) * layer.time + 0.1;
  const k = batchFactor(PRICING, qty);

  const parts = {
    setup: PRICING.setup,
    material: grams1 * qty * material.price,
    machine: hours1 * qty * PRICING.hour * k,
    photo: p.photo ? PRICING.photoModeling : 0,
  };
  const raw = parts.setup + parts.material + parts.machine + parts.photo;
  const total = round10(Math.max(PRICING.minimum, raw));
  return {
    total,
    perPiece: round10(total / qty),
    grams: Math.round(grams1 * qty),
    hours: Math.round(hours1 * qty * k * 10) / 10,
    discount: Math.round((1 - k) * 100),
    material: material.name,
    layer: layer.name,
    infill,
    qty,
    parts: Object.fromEntries(Object.entries(parts).map(([key, v]) => [key, round10(v)])),
  };
}

// три варианта для одной модели — для карточек в чате
export function presetOptions(cfg, { volume, qty = 1, photo = false }) {
  return PRESETS.map((pr) => ({ ...pr, ...estimate(cfg, { volume, qty, photo, material: pr.material, layer: pr.layer, infill: pr.infill }), materialId: pr.material, layerId: pr.layer }));
}
