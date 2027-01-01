import ProductNameInput, { MatchDialog } from "./ProductNameInput";
import { applyChoices, currentDraft, nameOptions } from "./product-names.mjs";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Archive, Plus, Trash2, Save, RotateCcw, Search, X,
  Package, AlertCircle, ChevronDown,
} from "lucide-react";
import { DEFAULT_PACKAGING_WEIGHT_PERCENT, batchGrossWeight, DEFAULT_CONTAINER_VOLUME_M3, DEFAULT_ROSTOV_USD_RATE, rostovFreightRateRubPerM3, batchNetWeightKg, grossWeightWithPackaging, batchVolumeM3, purchaseBaseYuan, chinaDeliveryYuan, calculatePreliminaryCost, createDraft, createProduct, n } from "./preliminary-costing.mjs";

export async function request(path, method = "GET", body) {
  const response = await fetch("/api" + path, {
    credentials: "same-origin",
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json", "X-Local-App": "fbo" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.detail?.message || data.detail || "Не удалось выполнить запрос.");
    error.matches = data.detail?.matches;
    throw error;
  }
  return data;
}

export const money = value => new Intl.NumberFormat("ru-RU", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
}).format(Number.isFinite(Number(value)) ? Number(value) : 0) + " ₽";
const volumeFormat = new Intl.NumberFormat("ru-RU", { maximumSignificantDigits: 8 });
const quantity = value => new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(n(value));
const percent = value => new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(n(value)) + "%";
const formatDate = value => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" });
};
const calculationTitle = products => {
  const names = products.map(item => item.name.trim()).filter(Boolean);
  return (names.slice(0, 2).join(", ") + (names.length > 2 ? " +" + (names.length - 2) : "")).slice(0, 150);
};

function NumberField({ label, value, onChange, unit, step = "any", min = 0, max, help }) {
  return <label className="mc-field">
    <span>{label}</span>
    <div className="mc-input-wrap">
      <input type="number" min={min} max={max} step={step} value={value ?? ""} onChange={event => onChange(event.target.value)} />
      {unit && <small>{unit}</small>}
    </div>
    {help && <em>{help}</em>}
  </label>;
}

function BatchOutput({ label, value }) {
  return <label className="mc-field">
    <span>{label}</span>
    <output>{value}</output>
  </label>;
}

function TextField({ label, value, onChange, placeholder = "", maxLength }) {
  return <label className="mc-field">
    <span>{label}</span>
    <input type="text" value={value ?? ""} placeholder={placeholder} maxLength={maxLength} onChange={event => onChange(event.target.value)} />
  </label>;
}

export const routeNames = { route1: "Через Ростов", route2: "Через Южные ворота" };

function Breakdown({ product, route, showProductTotals }) {
  const cost = product[route];
  const basis = [
    ["Стоимость закупки с доставкой по Китаю", volumeFormat.format(route === "route1" ? cost.supplierTotalYuan : cost.purchaseTotalYuan) + " ¥"],
    [route === "route1" ? "Курс юаня" : "Курс юаня для оплаты товара", volumeFormat.format(route === "route1" ? cost.yuanToRubRate : cost.purchaseYuanToRubRate) + " ₽ за ¥"],
    ...(route === "route1" ? [
      ["Объём партии для доставки", volumeFormat.format(product.volumeM3) + " м³"],
      ["Пошлина этого товара", percent(product.dutyPercent)],
      ...(cost.transportMode === "fixed" ? [] : [["Тариф доставки", money(cost.freightRateRubPerM3) + "/м³"]]),
    ] : cost.transportMode === "fixed" ? [] : [["Курс юаня для оплаты доставки", volumeFormat.format(cost.freightYuanToRubRate) + " ₽ за ¥"]]),
  ];
  const expenses = route === "route1" ? [
    ["Товар и доставка до Саши", cost.goodsRub],
    ["Доставка до Ростова", cost.freightToRostovRub],
    ["Пошлина на товар", cost.dutyGoodsRub],
    ["Пошлина на доставку", cost.dutyFreightRub],
    ["НДС на товар", cost.vatGoodsRub],
    ["НДС на доставку", cost.vatFreightRub],
    ["Мой налог", cost.ownTaxRub],
  ] : [
    ["Первая оплата поставщику", cost.purchaseRub],
    ["Доставка до Южных ворот с упаковкой", cost.transportRub],
  ];
  return <details className="mc-breakdown">
    <summary>Состав себестоимости <ChevronDown size={16} aria-hidden="true" /></summary>
    <div className="mc-breakdown-grid mc-single-route">
      <div>
        <dl className="mc-calculation-basis">
          {basis.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
        {expenses.map(([label, value]) => <div className="mc-breakdown-row" key={label}><span>{label}</span><b>{money(value)}</b></div>)}
        <div className="mc-breakdown-row"><span>Доставка до Санкт-Петербурга</span><b>{money(cost.spbDeliveryRub)}</b></div>
        {route === "route2" && <div className="mc-breakdown-row"><span>Доля доставки до Южных ворот</span><b>{percent(cost.allocationShare * 100)}</b></div>}
        {showProductTotals && <div className="mc-breakdown-total"><span>Итого за партию</span><b>{money(cost.totalRub)}</b></div>}
      </div>
    </div>
  </details>;
}

export default function MarketCalculator({ shipment } = {}) {
  const [rawDraft, setDraft] = useState(() => shipment?.data ?? createDraft());
  const [matches, setMatches] = useState(null);
  const [productNames, setProductNames] = useState([]);
  const draft = useMemo(() => currentDraft(rawDraft, productNames), [rawDraft, productNames]);
  const [productNamesError, setProductNamesError] = useState("");
  const [namesRetry, setNamesRetry] = useState(0);
  const [shipmentName, setShipmentName] = useState(shipment?.name ?? "");
  const shipmentPath = shipment ? "/purchase-shipments/" + encodeURIComponent(shipment.id) : null;
  const [recordId, setRecordId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [formingShipment, setFormingShipment] = useState(false);
  const shipmentAttempt = useRef(null);
  const navigate = useNavigate();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiveQuery, setArchiveQuery] = useState("");
  const [archiveItems, setArchiveItems] = useState([]);
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [archiveError, setArchiveError] = useState("");
  const [loadingId, setLoadingId] = useState(null);
  const [collapsedProductIds, setCollapsedProductIds] = useState(() => new Set((shipment?.data?.products ?? []).map(product => product.id)));
  const shipmentProductIds = shipment?.data?.products?.map(product => product.id).join("|") ?? "";

  useEffect(() => {
    let active = true;
    let version = 0;
    function refreshNames() {
      const current = ++version;
      request("/preliminary-costs/product-names").then(
        result => { if (active && current === version) { setProductNames(nameOptions(result)); setProductNamesError(""); } },
        () => { if (active && current === version) setProductNamesError("Не удалось загрузить подсказки названий."); },
      );
    }
    refreshNames();
    window.addEventListener("focus", refreshNames);
    return () => { active = false; window.removeEventListener("focus", refreshNames); };
  }, [namesRetry]);

  useEffect(() => {
    setCollapsedProductIds(new Set((shipment?.data?.products ?? []).map(product => product.id)));
  }, [shipment?.id, shipmentProductIds]);

  const validProducts = draft.products.filter(product => product.name.trim() && n(product.quantity) >= 1);
  const route = draft.selectedRoute;
  const validContainerVolume = route !== "route1" || draft.route1.transportMode === "fixed" || n(draft.route1.containerVolumeM3) > 0;
  const totalNetWeight = draft.products.reduce((sum, product) => sum + batchNetWeightKg(product), 0);
  const validGrossWeight = draft.grossWeightMode !== "kg" ||
    (n(draft.totalGrossWeightKg) > 0 && n(draft.totalGrossWeightKg) >= totalNetWeight);
  const yuanRate = route === "route1" ? draft.route1.yuanToRubRate : draft.route2.purchaseYuanToRubRate;
  const calculationDraft = useMemo(() => ({
    ...draft,
    products: route && validContainerVolume && validGrossWeight ? draft.products.filter(product => product.name.trim() && n(product.quantity) >= 1) : [],
  }), [draft, route, validContainerVolume, validGrossWeight]);
  const calculated = useMemo(() => calculatePreliminaryCost(calculationDraft), [calculationDraft]);

  const updateProduct = (id, key, value, catalogId) => {
    setDraft(current => ({
      ...current,
      products: current.products.map(product => product.id === id ? { ...product, [key]: value, ...(key === "name" ? {catalogId} : {}) } : product),
    }));
    setNotice("");
    setError("");
  };

  const updateChinaDelivery = (id, mode) => {
    setDraft(current => ({ ...current, products: current.products.map(product => product.id === id
      ? { ...product, chinaDeliveryIncluded: mode === "included", deliveryToGuangzhouEnabled: mode === "separate" }
      : product) }));
  };

  const updateRoute = (route, key, value) => {
    setDraft(current => ({ ...current, [route]: { ...current[route], [key]: value } }));
    setNotice("");
    setError("");
  };

  const addProduct = () => {
    if (draft.products.length >= 100) {
      setError("В одном расчёте можно добавить не более 100 товаров.");
      return;
    }
    setDraft(current => ({ ...current, products: [...current.products, createProduct()] }));
    setNotice("");
  };

  const toggleProduct = id => setCollapsedProductIds(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  const removeProduct = id => {
    if (draft.products.length === 1) {
      setDraft(current => ({ ...current, products: [createProduct()] }));
      setCollapsedProductIds(new Set());
      setNotice("");
      return;
    }
    setDraft(current => ({ ...current, products: current.products.filter(product => product.id !== id) }));
    setCollapsedProductIds(current => {
      const next = new Set(current);
      next.delete(id);
      return next;
    });
    setNotice("");
  };

  const reset = () => {
    setDraft(createDraft());
    setCollapsedProductIds(new Set());
    setRecordId(null);
    setNotice("Создан новый расчёт. Предыдущая сохранённая запись осталась в архиве.");
    setError("");
  };

  const save = async (data = draft) => {
    if (!validProducts.length) {
      setError("Добавь хотя бы один товар и укажи его наименование и количество.");
      return;
    }
    if (validProducts.length !== draft.products.length) {
      setError("Заполни наименование и количество во всех строках или удали пустые товары.");
      return;
    }
    const title = calculationTitle(validProducts);
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const body = { name: shipment ? shipmentName.trim() : title, data };
      if (shipmentPath) {
        await request(shipmentPath, "PUT", body);
        navigate(shipmentPath, { replace: true });
        return;
      }
      const result = recordId
        ? await request("/preliminary-costs/" + encodeURIComponent(recordId), "PUT", body)
        : await request("/preliminary-costs", "POST", body);
      setRecordId(result.id);
      setNamesRetry(value => value + 1);
      setNotice(recordId ? "Изменения сохранены в архиве расчётов." : "Расчёт сохранён в архиве.");
    } catch (requestError) {
      if (requestError.matches) setMatches(requestError.matches);
      else setError(requestError.message || "Не удалось сохранить расчёт.");
    } finally {
      setSaving(false);
    }
  };

  const formShipment = async (data = draft) => {
    if (saving || formingShipment || !route || !validContainerVolume || !validGrossWeight || !validProducts.length) return;
    if (validProducts.length !== draft.products.length) {
      setError("Заполните наименование и количество у всех товаров или удалите пустые строки.");
      return;
    }
    if (shipmentAttempt.current?.draft !== draft) {
      shipmentAttempt.current = { draft, id: createProduct().id };
    }
    setFormingShipment(true);
    setError("");
    setNotice("");
    try {
      const shipment = await request("/purchase-shipments", "POST", {
        request_id: shipmentAttempt.current.id,
        calculation_id: recordId,
        name: calculationTitle(validProducts),
        data,
      });
      navigate("/purchase-shipments/" + encodeURIComponent(shipment.id));
    } catch (requestError) {
      if (requestError.matches) setMatches(requestError.matches);
      else setError(requestError.message || "Не удалось сформировать поставку.");
    } finally {
      setFormingShipment(false);
    }
  };

  useEffect(() => {
    if (!archiveOpen) return undefined;
    let active = true;
    const timer = window.setTimeout(async () => {
      setArchiveLoading(true);
      setArchiveError("");
      try {
        const result = await request("/preliminary-costs?q=" + encodeURIComponent(archiveQuery));
        if (active) setArchiveItems(result.items || []);
      } catch (requestError) {
        if (active) setArchiveError(requestError.message || "Не удалось загрузить архив.");
      } finally {
        if (active) setArchiveLoading(false);
      }
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [archiveOpen, archiveQuery]);

  const openArchive = () => {
    setArchiveQuery("");
    setArchiveError("");
    setArchiveOpen(true);
  };

  const loadArchived = async id => {
    setLoadingId(id);
    setArchiveError("");
    try {
      const result = await request("/preliminary-costs/" + encodeURIComponent(id));
      const { yuanToRubRate: oldCommonRate, ...saved } = result.data;
      const route1 = result.data.route1;
      setDraft({
        ...saved,
        selectedRoute: saved.selectedRoute ?? "",
        grossWeightMode: saved.grossWeightMode ?? "percent",
        packagingWeightPercent: result.data.packagingWeightPercent ?? DEFAULT_PACKAGING_WEIGHT_PERCENT,
        route1: {
          ...route1,
          yuanToRubRate: oldCommonRate ?? route1.yuanToRubRate,
          containerCostUsd: route1.containerCostUsd ?? route1.freightRateRubPerM3 * DEFAULT_CONTAINER_VOLUME_M3 / DEFAULT_ROSTOV_USD_RATE,
          containerVolumeM3: route1.containerVolumeM3 ?? DEFAULT_CONTAINER_VOLUME_M3,
        },
        route2: {
          ...saved.route2,
          purchaseYuanToRubRate: oldCommonRate ?? saved.route2.purchaseYuanToRubRate,
          freightYuanToRubRate: oldCommonRate ?? saved.route2.freightYuanToRubRate,
        },
      });
      setRecordId(result.id);
      setCollapsedProductIds(new Set(saved.products.map(product => product.id)));
      setArchiveOpen(false);
      const notices = [];

      if (result.data.packagingWeightPercent == null) {
        notices.push("Расчёт обновлён: брутто учитывает 10% упаковки. Ранее введённые дополнительные расходы исключены.");
      }
      setNotice(notices.join(" ") || "Открыт сохранённый расчёт.");
      setError("");
    } catch (requestError) {
      setArchiveError(requestError.message || "Не удалось открыть расчёт.");
    } finally {
      setLoadingId(null);
    }
  };

  const deleteArchived = async item => {
    if (!window.confirm("Удалить расчёт «" + item.name + "» из архива?")) return;
    try {
      await request("/preliminary-costs/" + encodeURIComponent(item.id), "DELETE");
      setArchiveItems(current => current.filter(row => row.id !== item.id));
      if (recordId === item.id) setRecordId(null);
      setNotice("Расчёт удалён из архива.");
    } catch (requestError) {
      setArchiveError(requestError.message || "Не удалось удалить расчёт.");
    }
  };

  const result = calculated.summary?.[route];

  return <div className="mc-page">
    {matches && <MatchDialog matches={matches} cancel={() => setMatches(null)} confirm={choices => {
      setMatches(null);
      const data = applyChoices(draft, choices);
      if (shipmentPath) save(data);
      else formShipment(data);
    }}/>}
    <div className="mc-header">
      <div className="mc-heading-copy">
        <h1>{shipment ? "Редактирование поставки" : "Предварительная себестоимость"}</h1>
        {recordId && <span className="mc-record-state">Редактируется запись из архива</span>}
      </div>
      <div className="mc-header-actions">
        {shipmentPath
          ? <Link className="mc-button mc-button-light" to={shipmentPath}>Отмена</Link>
          : <button type="button" className="mc-button mc-button-light" onClick={openArchive}><Archive size={16} /> Архив расчётов</button>}
        <button type="button" className="mc-button mc-button-primary" onClick={() => save()} disabled={saving || formingShipment || !validProducts.length || !route || !validContainerVolume || !validGrossWeight || (shipment && !shipmentName.trim())}><Save size={16} /> {saving ? "Сохраняем…" : shipment || recordId ? "Сохранить изменения" : "Сохранить расчёт"}</button>
        {!shipment && <button type="button" className="mc-icon-button" onClick={reset} title="Новый расчёт" aria-label="Новый расчёт"><RotateCcw size={17} /></button>}
      </div>
    </div>

    {error && <div className="mc-alert mc-alert-error" role="alert"><AlertCircle size={17} />{error}</div>}
    {notice && <div className="mc-alert mc-alert-success" role="status">{notice}</div>}

    {shipment && <section className="mc-panel">
      <div className="mc-shipment-fields">
        <TextField label="Название поставки" value={shipmentName} onChange={setShipmentName} maxLength={160} />
        <label className="mc-field"><span>Дата отправки из Китая</span>
          <input type="date" value={draft.departureDate || ""} onChange={event => setDraft(current => ({ ...current, departureDate: event.target.value }))} />
        </label>
        <label className="mc-field"><span>{route === "route1" ? "Дата прибытия в Ростов" : "Дата прибытия на Южные ворота"}</span>
          <input type="date" min={draft.departureDate || undefined} value={draft.southGatesArrivalDate || ""}
            onChange={event => setDraft(current => ({ ...current, southGatesArrivalDate: event.target.value }))} />
        </label>
        <label className="mc-field"><span>Дата прибытия в Санкт-Петербург</span>
          <input type="date" min={draft.southGatesArrivalDate || draft.departureDate || undefined}
            value={draft.spbArrivalDate || ""} onChange={event => setDraft(current => ({ ...current, spbArrivalDate: event.target.value }))} />
        </label>
      </div>
    </section>}

    <section className="mc-panel">
      <div className="mc-section-heading mc-add-product-sticky">
        <div><h2>Товары и параметры поставки</h2></div>
        <button type="button" className="mc-button mc-button-light" onClick={addProduct}><Plus size={16} /> Добавить товар</button>
      </div>
      {!validGrossWeight && <p className="mc-alert mc-alert-error" role="alert">Укажите общий вес брутто больше нуля и не меньше суммарного нетто ({volumeFormat.format(totalNetWeight)} кг).</p>}
      <div className="mc-general-parameters">
        <label className="mc-field"><span>Вес брутто</span>
          <select value={draft.grossWeightMode ?? "percent"} onChange={event => setDraft(current => ({ ...current, grossWeightMode: event.target.value }))}>
            <option value="percent">Рассчитать через процент упаковки</option>
            <option value="kg">Общий вес партии известен, кг</option>
          </select>
        </label>
        {draft.grossWeightMode === "kg"
          ? <NumberField label="Общий вес брутто всей поставки" value={draft.totalGrossWeightKg} onChange={value => setDraft(current => ({ ...current, totalGrossWeightKg: value }))} unit="кг" help="Включая упаковку, для всех товаров вместе." />
          : <NumberField label="Вес упаковки от нетто" value={draft.packagingWeightPercent} onChange={value => setDraft(current => ({ ...current, packagingWeightPercent: value }))} unit="%" help="Для всех товаров. Брутто = нетто + вес упаковки." />}
        {draft.grossWeightMode !== "kg" && <BatchOutput label="Общий вес брутто" value={volumeFormat.format(batchGrossWeight(draft)) + " кг"} />}

      </div>

      {productNamesError && <p className="mc-name-load-error" role="status">{productNamesError}
        <button type="button" className="mc-button mc-button-light" onClick={() => setNamesRetry(value => value + 1)}>Повторить</button>
      </p>}
      {draft.products.map(product => {
        const volume = batchVolumeM3(product);
        const netWeight = batchNetWeightKg(product);
        const deliveryToGuangzhouEnabled = product.deliveryToGuangzhouEnabled ?? (n(product.deliveryToGuangzhouYuan) > 0);
        const deliveryMode = product.chinaDeliveryIncluded ? "included" : deliveryToGuangzhouEnabled ? "separate" : "none";
        const goodsYuan = purchaseBaseYuan(product) + chinaDeliveryYuan(product, route || "route1");
        const volumeMode = product.volumeMode ?? ([product.lengthCm, product.widthCm, product.heightCm].some(n) ? "dimensions" : n(product.volumeM3) > 0 ? "manual" : "dimensions");
        const expanded = !collapsedProductIds.has(product.id);
        const fieldsId = "mc-product-fields-" + product.id;
        return <article className={"mc-product-card " + (expanded ? "is-expanded" : "is-collapsed")} key={product.id}>
          <div className="mc-product-heading">
            <button type="button" className="mc-product-toggle" onClick={() => toggleProduct(product.id)}
              aria-expanded={expanded} aria-controls={fieldsId}
              aria-label={(expanded ? "Свернуть" : "Развернуть") + " параметры товара " + (product.name.trim() || "без названия")}>
              <span className="mc-product-summary">
                <strong>{product.name.trim() || "Новый товар"}</strong>
                <span className="mc-product-summary-facts">
                  <span>Количество: {quantity(product.quantity)} шт.</span>
                  <span>Объём: {volumeFormat.format(volume)} м³</span>
                  <span>Вес: {volumeFormat.format(draft.grossWeightMode === "kg" ? netWeight : grossWeightWithPackaging(netWeight, draft.packagingWeightPercent ?? DEFAULT_PACKAGING_WEIGHT_PERCENT))} кг ({draft.grossWeightMode === "kg" ? "нетто" : "брутто"})</span>
                </span>
              </span>
              <ChevronDown className="mc-product-toggle-icon" size={18} aria-hidden="true" />
            </button>
            <button type="button" className="mc-remove-button" onClick={() => removeProduct(product.id)} title="Удалить товар" aria-label="Удалить товар"><Trash2 size={16} /></button>
          </div>
          {expanded && <div className="mc-product-edit" id={fieldsId}>
            <fieldset className="mc-input-section mc-identity-section">
              <legend>Товар</legend>
              <div className="mc-product-fields">
                <ProductNameInput value={product.name} catalogId={product.catalogId} onChange={(value, id) => updateProduct(product.id, "name", value, id)} names={productNames} />
                <TextField label="Артикул / код" value={product.article} onChange={value => updateProduct(product.id, "article", value)} placeholder="Необязательно" maxLength={80} />
                <NumberField label="Количество" value={product.quantity} onChange={value => updateProduct(product.id, "quantity", value)} unit="шт." step="1" min="1" />
              </div>
            </fieldset>
            <div className="mc-product-sections">
              <fieldset className="mc-input-section">
                <legend>Закупка</legend>
                <div className="mc-section-fields">
                  <label className="mc-field"><span>Стоимость закупки</span>
                    <select value={product.priceMode || "unit"} onChange={event => updateProduct(product.id, "priceMode", event.target.value)}>
                      <option value="unit">Цена за единицу</option><option value="batch">Стоимость всей партии</option>
                    </select>
                  </label>
                  {product.priceMode === "batch"
                    ? <NumberField label="Стоимость всей партии" value={product.batchPriceYuan} onChange={value => updateProduct(product.id, "batchPriceYuan", value)} unit="¥" />
                    : <NumberField label="Цена за 1 штуку" value={product.unitPriceYuan} onChange={value => updateProduct(product.id, "unitPriceYuan", value)} unit="¥" />}
                  <NumberField label="Пошлина товара" value={product.dutyPercent} onChange={value => updateProduct(product.id, "dutyPercent", value)} unit="%" max={100} help="Применяется для маршрута через Ростов." />
                </div>
                <div className="mc-section-totals">
                  <BatchOutput label="Закупка с доставкой по Китаю" value={volumeFormat.format(goodsYuan) + " ¥"} />
                  {route && <BatchOutput label="Стоимость в рублях в Китае" value={money(goodsYuan * n(yuanRate))} />}
                </div>
              </fieldset>
              <fieldset className="mc-input-section">
                <legend>Доставка по Китаю</legend>
                <div className="mc-section-fields">
                  <label className="mc-field mc-section-wide"><span>Оплата доставки</span>
                    <select value={deliveryMode} onChange={event => updateChinaDelivery(product.id, event.target.value)}>
                      <option value="none">Без дополнительной оплаты</option>
                      <option value="included">Уже включена в стоимость закупки</option>
                      <option value="separate">Оплачивается отдельно</option>
                    </select>
                  </label>
                  {deliveryMode === "separate" && <NumberField label="Цена за доставку в юанях" value={product.deliveryToGuangzhouYuan} onChange={value => updateProduct(product.id, "deliveryToGuangzhouYuan", value)} unit="¥" help="За все коробки этого товара." />}
                  {!product.chinaDeliveryIncluded && n(product.deliveryToSashaYuan) > 0 && <NumberField label="Доставка до Саши из сохранённого расчёта" value={product.deliveryToSashaYuan} onChange={value => updateProduct(product.id, "deliveryToSashaYuan", value)} unit="¥" help="Учитывается для маршрута через Ростов." />}
                </div>
                {deliveryMode === "included" && <p className="mc-section-note">Доставка входит в указанную цену закупки.</p>}
              </fieldset>
              <fieldset className="mc-input-section">
                <legend>Габариты и объём</legend>
                <div className="mc-section-fields">
                  <label className="mc-field mc-section-wide"><span>Способ расчёта объёма</span>
                    <select value={volumeMode} onChange={event => updateProduct(product.id, "volumeMode", event.target.value)}>
                      <option value="dimensions">По размерам одной штуки</option><option value="manual">Общий объём коробок известен</option>
                    </select>
                  </label>
                  {volumeMode === "manual"
                    ? <NumberField label="Общий объём коробок этого товара" value={product.volumeM3} onChange={value => updateProduct(product.id, "volumeM3", value)} unit="м³" step="any" help="С упаковкой, за всю партию этого товара." />
                    : <div className="mc-dimension-fields mc-section-wide">
                      <NumberField label="Длина" value={product.lengthCm || ""} onChange={value => updateProduct(product.id, "lengthCm", value)} unit="см" />
                      <NumberField label="Ширина" value={product.widthCm || ""} onChange={value => updateProduct(product.id, "widthCm", value)} unit="см" />
                      <NumberField label="Высота" value={product.heightCm || ""} onChange={value => updateProduct(product.id, "heightCm", value)} unit="см" />
                    </div>}
                </div>
                <div className="mc-section-totals"><BatchOutput label="Объём партии" value={volume > 0 ? volumeFormat.format(volume) + " м³" : "—"} /></div>
              </fieldset>
              <fieldset className="mc-input-section">
                <legend>Вес</legend>
                <div className="mc-section-fields">
                  <NumberField label="Вес нетто одной штуки" value={product.unitNetWeightG} onChange={value => updateProduct(product.id, "unitNetWeightG", value)} unit="г" />
                </div>
                <div className="mc-section-totals">
                  <BatchOutput label="Вес нетто партии" value={netWeight > 0 ? volumeFormat.format(netWeight) + " кг" : "—"} />
                  {draft.grossWeightMode !== "kg" && <BatchOutput label="Вес брутто партии" value={netWeight > 0 ? volumeFormat.format((batchGrossWeight(draft) * netWeight / totalNetWeight)) + " кг" : "—"} />}
                </div>
              </fieldset>
            </div>
          </div>}
        </article>;
      })}
    </section>

    <section className="mc-panel mc-route-select-panel">
      <label className="mc-field mc-route-select">
        <span>Маршрут доставки</span>
        <select value={route} onChange={event => setDraft(current => ({ ...current, selectedRoute: event.target.value }))}>
          <option value="">Выберите маршрут</option>
          {Object.entries(routeNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>
    </section>

    {route === "route1" &&
      <section className="mc-panel mc-route-panel mc-route-rostov">
        <div className="mc-route-heading">
          <span className="mc-route-number">МАРШРУТ 1</span>
          <h2>Через Ростов</h2>
          <p>Китай → Ростов</p>
        </div>
        <div className="mc-field-grid">
          <label className="mc-field"><span>Стоимость доставки до Ростова</span>
            <select value={draft.route1.transportMode ?? "rates"} onChange={event => updateRoute("route1", "transportMode", event.target.value)}>
              <option value="rates">По тарифам</option><option value="fixed">Фиксированная сумма, ₽</option>
            </select>
          </label>
          {draft.route1.transportMode === "fixed"
            ? <NumberField label="Доставка до Ростова с упаковкой" value={draft.route1.fixedTransportRub ?? 0} onChange={value => updateRoute("route1", "fixedTransportRub", value)} unit="₽" help="Общая сумма за всю партию. Распределяется по количеству товаров." />
            : <>
          <NumberField label="Курс юаня" value={draft.route1.yuanToRubRate} onChange={value => updateRoute("route1", "yuanToRubRate", value)} unit="₽ за ¥" />
          <NumberField label="Наценка к оплате товара" value={draft.route1.purchaseMarkupPercent} onChange={value => updateRoute("route1", "purchaseMarkupPercent", value)} unit="%" step="0.1" />
          <NumberField label="Стоимость перевозки контейнера" value={draft.route1.containerCostUsd} onChange={value => updateRoute("route1", "containerCostUsd", value)} unit="$" />
          <NumberField label="Полезный объём контейнера" value={draft.route1.containerVolumeM3} onChange={value => updateRoute("route1", "containerVolumeM3", value)} unit="м³" />
          <NumberField label="Курс доллара для Ростова" value={draft.route1.usdToRubRate ?? DEFAULT_ROSTOV_USD_RATE} onChange={value => updateRoute("route1", "usdToRubRate", value)} unit="₽ за $" />
          <BatchOutput label="Доставка до Ростова, ₽/м³" value={validContainerVolume ? money(rostovFreightRateRubPerM3(draft.route1)) : "—"} />
          <NumberField label="Доля доставки под пошлину" value={draft.route1.dutyableFreightPercent} onChange={value => updateRoute("route1", "dutyableFreightPercent", value)} unit="%" step="0.1" />
          <NumberField label="НДС" value={draft.route1.vatPercent} onChange={value => updateRoute("route1", "vatPercent", value)} unit="%" step="0.1" />
          <NumberField label="Мой налог" value={draft.route1.ownTaxPercent} onChange={value => updateRoute("route1", "ownTaxPercent", value)} unit="%" step="0.1" />
          </>}
        </div>
        <fieldset className="mc-input-section mc-onward-delivery">
          <legend>Доставка до Санкт-Петербурга</legend>
          <div className="mc-section-fields">
            <NumberField label="Ростов → Санкт-Петербург" value={draft.route1.spbDeliveryRub ?? 0} onChange={value => updateRoute("route1", "spbDeliveryRub", value)} unit="₽" help="За всю партию. Включается в себестоимость пропорционально количеству товаров." />
          </div>
        </fieldset>
      </section>}

    {route === "route2" && <section className="mc-panel mc-route-panel mc-route-south">
        <div className="mc-route-heading">
          <span className="mc-route-number">МАРШРУТ 2</span>
          <h2>Через Южные ворота</h2>
          <p>Китай → Южные ворота (Москва)</p>
        </div>
        <div className="mc-field-grid">
          <NumberField label="Курс юаня для оплаты товара" value={draft.route2.purchaseYuanToRubRate} onChange={value => updateRoute("route2", "purchaseYuanToRubRate", value)} unit="₽ за ¥" />
          <label className="mc-field"><span>Стоимость доставки до Южных ворот</span>
            <select value={draft.route2.transportMode ?? "rates"} onChange={event => updateRoute("route2", "transportMode", event.target.value)}>
              <option value="rates">По тарифам</option><option value="fixed">Фиксированная сумма, ₽</option>
            </select>
          </label>
          {draft.route2.transportMode === "fixed"
            ? <NumberField label="Доставка до Южных ворот с упаковкой" value={draft.route2.fixedTransportRub ?? 0} onChange={value => updateRoute("route2", "fixedTransportRub", value)} unit="₽" help="Общая сумма за всю партию. Распределяется по количеству товаров." />
            : <>
          <NumberField label="Курс юаня для оплаты доставки" value={draft.route2.freightYuanToRubRate} onChange={value => updateRoute("route2", "freightYuanToRubRate", value)} unit="₽ за ¥" />
          <NumberField label="Курс доллара в юани" value={draft.route2.usdToYuanRate} onChange={value => updateRoute("route2", "usdToYuanRate", value)} unit="¥ за $" />
          <NumberField label="Автодоставка за килограмм" value={draft.route2.autoFreightUsdPerKg} onChange={value => updateRoute("route2", "autoFreightUsdPerKg", value)} unit="$ / кг" />
          <NumberField label="Упаковка за коробку" value={draft.route2.packagingPerBoxUsd} onChange={value => updateRoute("route2", "packagingPerBoxUsd", value)} unit="$" />
          <NumberField label="Количество коробок" value={draft.route2.boxCount} onChange={value => updateRoute("route2", "boxCount", value)} unit="шт." step="1" />
          </>}
        </div>
        <fieldset className="mc-input-section mc-onward-delivery">
          <legend>Доставка до Санкт-Петербурга</legend>
          <div className="mc-section-fields">
            <NumberField label="Южные ворота → Санкт-Петербург" value={draft.route2.spbDeliveryRub ?? 0} onChange={value => updateRoute("route2", "spbDeliveryRub", value)} unit="₽" help="За всю партию. Включается в себестоимость пропорционально количеству товаров." />
          </div>
        </fieldset>
      </section>}

    {route && <section className="mc-results-section">
      <div className="mc-results-heading">
        <div><h2>Себестоимость</h2></div>
      </div>
      {result && <article className={"mc-result-card " + (route === "route1" ? "mc-result-rostov" : "mc-result-south")}>
        <div className="mc-result-top"><span>{routeNames[route]}</span></div>
        <strong>{money(result.averageCostPerUnit)} <small>{calculated.products.length > 1 ? "/ шт. в среднем" : "/ шт."}</small></strong>
        <div className="mc-breakdown-row"><span>{route === "route1" ? "Доставка до Ростова" : "Доставка до Южных ворот"}</span><b>{money(result.transportRub)}</b></div>
        <div className="mc-breakdown-row"><span>Доставка до Санкт-Петербурга</span><b>{money(result.spbDeliveryRub)}</b></div>
        <div className="mc-result-total"><span>Полная стоимость партии</span><b>{money(result.totalRub)}</b></div>
      </article>}

      {calculated.products.length > 0 && <div className="mc-cost-products" aria-label="Состав себестоимости по товарам">
        {calculated.products.map(product => <article className="mc-cost-product" key={product.id}>
          <div className="mc-cost-product-heading">
            <div><strong>{product.name.trim() || "Товар"}</strong><span>{quantity(product.quantity)} шт.</span></div>
            <strong>{money(product[route].costPerUnit)} <small>/ шт.</small></strong>
          </div>
          <Breakdown product={product} route={route} showProductTotals={true} />
        </article>)}
      </div>}

      {calculated.warnings.length > 0 && <div className="mc-alert mc-alert-warning"><AlertCircle size={17} /><div>{calculated.warnings.map((warning, index) => <div key={index}>{warning}</div>)}</div></div>}

      {result && !shipment && <div className="mc-header-actions mt-4">
        <button type="button" className="mc-button mc-button-primary" disabled={saving || formingShipment || !validGrossWeight} onClick={() => formShipment()}>
          <Package size={16} /> {formingShipment ? "Формируем…" : "Сформировать поставку"}
        </button>
      </div>}
      {!calculated.products.length && <div className="mc-empty-results"><Package size={27} /><strong>{validContainerVolume ? "Добавь товары, чтобы увидеть себестоимость" : "Укажите полезный объём контейнера больше нуля"}</strong><span>Результаты пересчитываются автоматически при изменении параметров.</span></div>}
    </section>}

    {archiveOpen && <div className="mc-archive-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setArchiveOpen(false); }}>
      <section className="mc-archive-dialog" role="dialog" aria-modal="true" aria-labelledby="mc-archive-title">
        <div className="mc-archive-header">
          <div><h2 id="mc-archive-title">Архив предварительных расчётов</h2><p>Сохранённые варианты закупки. Открой расчёт, чтобы изменить цены, вес, тарифы или маршрут.</p></div>
          <button type="button" className="mc-archive-close" aria-label="Закрыть архив" onClick={() => setArchiveOpen(false)}><X size={19} /></button>
        </div>
        <label className="mc-archive-search"><Search size={18} /><input type="search" value={archiveQuery} maxLength={100} onChange={event => setArchiveQuery(event.target.value)} placeholder="Поиск по названию расчёта или товара…" autoFocus /></label>
        <div className="mc-archive-list" aria-live="polite">
          {archiveLoading && <div className="mc-archive-state">Загружаем архив…</div>}
          {!archiveLoading && archiveError && <div className="mc-archive-error">{archiveError}</div>}
          {!archiveLoading && !archiveError && !archiveItems.length && <div className="mc-archive-empty"><Archive size={28} /><strong>{archiveQuery ? "Ничего не найдено" : "Архив пока пуст"}</strong><span>{archiveQuery ? "Попробуй изменить поисковый запрос." : "Сохрани предварительный расчёт — он появится здесь."}</span></div>}
          {!archiveLoading && archiveItems.map(item => <div className="mc-archive-item" key={item.id}>
            <button type="button" className="mc-archive-item-main" onClick={() => loadArchived(item.id)} disabled={loadingId === item.id}>
              <strong>{item.name}</strong>
              <span>Изменён: {formatDate(item.updated_at)}</span>
              <em>{loadingId === item.id ? "Открываем…" : "Открыть и редактировать"}</em>
            </button>
            <button type="button" className="mc-archive-delete" title="Удалить расчёт" aria-label={"Удалить " + item.name} onClick={() => deleteArchived(item)}><Trash2 size={16} /></button>
          </div>)}
        </div>
        <div className="mc-archive-footer"><span>{archiveItems.length} расчётов в списке</span><button type="button" className="mc-button mc-button-primary" onClick={() => { reset(); setArchiveOpen(false); }}>Новый расчёт</button></div>
      </section>
    </div>}
  </div>;
}
