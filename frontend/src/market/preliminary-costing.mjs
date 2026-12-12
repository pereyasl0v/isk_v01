export const DEFAULT_ROSTOV_USD_RATE = 95;
export const DEFAULT_CONTAINER_VOLUME_M3 = 65;
const DEFAULT_CONTAINER_COST_USD = 17000;

export const DEFAULT_ROUTE1 = {
  yuanToRubRate: 14.2,
  purchaseMarkupPercent: 7,
  // Source workbook: 17,000 * 95 / 65 * product volume.
  freightRateRubPerM3: DEFAULT_CONTAINER_COST_USD * DEFAULT_ROSTOV_USD_RATE / DEFAULT_CONTAINER_VOLUME_M3,
  dutyableFreightPercent: 60,
  vatPercent: 22,
  ownTaxPercent: 20,
  deliveryToSpbRub: 0,
  transportMode: "rates",
  fixedTransportRub: 0,
  spbDeliveryRub: 0,
  loadersRub: 0,
  unloadersRub: 0,
  otherRub: 0,
  allocationMethod: "volume",
};

export const DEFAULT_ROUTE2 = {
  purchaseYuanToRubRate: 11.8,
  usdToYuanRate: 6.8,
  freightYuanToRubRate: 12.4,
  autoFreightUsdPerKg: 3.2,
  packagingPerBoxUsd: 3,
  boxCount: 0,
  grossWeightKg: 0,
  deliveryToSpbRub: 0,
  transportMode: "rates",
  fixedTransportRub: 0,
  spbDeliveryRub: 0,
  deliveryToHomeRub: 0,
  loadersRub: 0,
  packingRub: 0,
  otherRub: 0,
};

export const createProduct = () => ({
  id: globalThis.crypto?.randomUUID?.() || ("product-" + Date.now() + "-" + Math.random().toString(16).slice(2)),
  name: "",
  article: "",
  quantity: 1,
  priceMode: "unit",
  batchPriceYuan: 0,
  unitPriceYuan: 0,
  chinaDeliveryIncluded: false,
  deliveryToSashaYuan: 0,
  deliveryToGuangzhouYuan: 0,
  deliveryToGuangzhouEnabled: false,
  dutyPercent: 6.5,
  lengthCm: "",
  widthCm: "",
  heightCm: "",
  volumeMode: "dimensions",
  volumeM3: 0,
  grossWeightKg: 0,
  netWeightKg: 0,
  unitNetWeightG: 0,
});

export const DEFAULT_PACKAGING_WEIGHT_PERCENT = 10;

export const createDraft = () => ({
  grossWeightMode: "percent",
  totalGrossWeightKg: 0,
  packagingWeightPercent: DEFAULT_PACKAGING_WEIGHT_PERCENT,
  selectedRoute: "",
  products: [createProduct()],
  route1: { ...DEFAULT_ROUTE1, usdToRubRate: DEFAULT_ROSTOV_USD_RATE,
    containerCostUsd: DEFAULT_CONTAINER_COST_USD, containerVolumeM3: DEFAULT_CONTAINER_VOLUME_M3 },
  route2: { ...DEFAULT_ROUTE2 },
});

export const n = value => {
  const parsed = Number(String(value ?? 0).replace(",", "."));
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
};

export function batchVolumeM3(product) {
  if (product.volumeMode === "manual") return n(product.volumeM3);
  const dimensions = [product.lengthCm, product.widthCm, product.heightCm].map(n);
  if (dimensions.every(value => value === 0)) return n(product.volumeM3);
  return dimensions.reduce((volume, size) => volume * size, n(product.quantity)) / 1_000_000;
}

export function purchaseBaseYuan(product) {
  return product.priceMode === "batch" ? n(product.batchPriceYuan) : n(product.quantity) * n(product.unitPriceYuan);
}

export function chinaDeliveryYuan(product, route) {
  if (product.chinaDeliveryIncluded) return 0;
  const delivery = product.deliveryToGuangzhouEnabled === false ? 0 : n(product.deliveryToGuangzhouYuan);
  return delivery + (route === "route1" ? n(product.deliveryToSashaYuan) : 0);
}

export function batchNetWeightKg(product) {
  return n(product.unitNetWeightG) > 0
    ? n(product.unitNetWeightG) * n(product.quantity) / 1000
    : n(product.netWeightKg);
}

export function rostovFreightRateRubPerM3(route) {
  const rate = route.usdToRubRate ?? DEFAULT_ROSTOV_USD_RATE;
  if (route.containerCostUsd != null) {
    const volume = n(route.containerVolumeM3 ?? DEFAULT_CONTAINER_VOLUME_M3);
    return volume > 0 ? n(route.containerCostUsd) * n(rate) / volume : 0;
  }
  return n(route.freightRateRubPerM3) * (n(rate) / DEFAULT_ROSTOV_USD_RATE);
}

export function batchGrossWeight(draft) {
  const net = (draft.products || []).reduce((sum, product) => sum + batchNetWeightKg(product), 0);
  return draft.grossWeightMode === "kg"
    ? Math.max(net, n(draft.totalGrossWeightKg))
    : grossWeightWithPackaging(net, draft.packagingWeightPercent ?? DEFAULT_PACKAGING_WEIGHT_PERCENT);
}

export function grossWeightWithPackaging(netWeight, packagingWeightPercent) {
  return netWeight * (1 + n(packagingWeightPercent) / 100);
}

function shares(products, method) {
  let weights;
  if (method === "volume") weights = products.map(product => n(product.volumeM3));
  else if (method === "weight") weights = products.map(product =>
    n(product.grossWeightKg) || product.netWeightKg
  );
  else if (method === "value") weights = products.map(product => purchaseBaseYuan(product));
  else weights = products.map(product => n(product.quantity));
  let total = weights.reduce((sum, value) => sum + value, 0);
  if (total <= 0) {
    weights = products.map(product => n(product.quantity));
    total = weights.reduce((sum, value) => sum + value, 0);
  }
  return weights.map(value => total > 0 ? value / total : 0);
}

export function calculatePreliminaryCost(draft) {
  const products = Array.isArray(draft?.products)
    ? draft.products.map(product => ({ ...product, volumeM3: batchVolumeM3(product), netWeightKg: batchNetWeightKg(product) }))
    : [];
  const route1 = { ...DEFAULT_ROUTE1, ...(draft?.route1 || {}) };
  const route2 = { ...DEFAULT_ROUTE2, ...(draft?.route2 || {}) };
  const selectedRoute = draft?.selectedRoute;
  const commonRate = selectedRoute ? null : draft?.yuanToRubRate;
  if (selectedRoute === "" || !products.length) return { products: [], summary: null, warnings: [] };

  const warnings = [];
  const packagingPercent = draft?.packagingWeightPercent;
  const deliveryShares = shares(products.map(product => ({...product, grossWeightKg: 0})), "weight");
  if ([...(selectedRoute !== "route2" ? [route1] : []), ...(selectedRoute !== "route1" ? [route2] : [])].some(route => n(route.spbDeliveryRub) || route.transportMode === "fixed") && products.some(product => !product.netWeightKg)) {
    warnings.push("Для распределения доставки укажите вес всех товаров. Если общий вес равен нулю, сумма распределяется по количеству.");
  }
  const totalQuantity = products.reduce((sum, product) => sum + Math.max(1, n(product.quantity)), 0);
  const calculateRostov = () => {
    const fixedTransport = route1.transportMode === "fixed";
    const freightRate = fixedTransport ? 0 : rostovFreightRateRubPerM3(route1);
    const route1Shares = shares(products, route1.allocationMethod);
    const route1Shared = packagingPercent == null
      ? n(route1.deliveryToSpbRub) + n(route1.loadersRub) + n(route1.unloadersRub) + n(route1.otherRub)
      : 0;

    const route1Rows = products.map((product, index) => {
      const quantity = Math.max(1, n(product.quantity));
      const deliveryToGuangzhouYuan = chinaDeliveryYuan(product, "route1");
      const supplierTotalYuan = purchaseBaseYuan(product) + deliveryToGuangzhouYuan;
      const goodsRub = supplierTotalYuan * n(commonRate ?? route1.yuanToRubRate)
        * (1 + n(route1.purchaseMarkupPercent) / 100);
      const freightToRostovRub = fixedTransport ? n(route1.fixedTransportRub) * deliveryShares[index] : n(product.volumeM3) * freightRate;
      const taxableFreightRub = freightToRostovRub * n(route1.dutyableFreightPercent) / 100;
      const dutyGoodsRub = goodsRub * n(product.dutyPercent) / 100;
      const dutyFreightRub = taxableFreightRub * n(product.dutyPercent) / 100;
      const vatGoodsRub = goodsRub * n(route1.vatPercent) / 100;
      const vatFreightRub = taxableFreightRub * n(route1.vatPercent) / 100;
      const taxBase = freightToRostovRub + goodsRub + dutyGoodsRub + dutyFreightRub + vatGoodsRub + vatFreightRub;
      const ownTaxRub = taxBase * n(route1.ownTaxPercent) / 100;
      const spbDeliveryRub = n(route1.spbDeliveryRub) * deliveryShares[index];
      const allocatedAdditionalRub = route1Shared * route1Shares[index] + spbDeliveryRub;
      const totalRub = taxBase + ownTaxRub + allocatedAdditionalRub;
      if (freightRate && !n(product.volumeM3)) {
        warnings.push("«" + (product.name || "Без названия") + "»: укажите размеры одной штуки или общий объём коробок для расчёта доставки через Ростов.");
      }
      return {
        id: product.id,
        supplierTotalYuan,
        yuanToRubRate: n(commonRate ?? route1.yuanToRubRate),
        freightRateRubPerM3: freightRate,
        transportMode: route1.transportMode,
        spbDeliveryRub,
        goodsRub,
        freightToRostovRub,
        taxableFreightRub,
        dutyGoodsRub,
        dutyFreightRub,
        vatGoodsRub,
        vatFreightRub,
        ownTaxRub,
        allocatedAdditionalRub,
        allocationShare: route1Shares[index],
        totalRub,
        costPerUnit: totalRub / quantity,
      };
    });
    const totalRub = route1Rows.reduce((sum, row) => sum + row.totalRub, 0);
    return { rows: route1Rows, summary: {
      totalRub, averageCostPerUnit: totalRub / totalQuantity, sharedExpensesRub: route1Shared + n(route1.spbDeliveryRub), spbDeliveryRub: n(route1.spbDeliveryRub), transportRub: route1Rows.reduce((sum,row)=>sum+row.freightToRostovRub,0), totalQuantity,
    } };
  };
  const calculateSouthGates = () => {
    const netWeights = products.map(product => product.netWeightKg);
    const totalNetWeight = netWeights.reduce((sum, value) => sum + value, 0);
    let grossWeight = draft.grossWeightMode === "kg" ? n(draft.totalGrossWeightKg) : packagingPercent == null
      ? n(route2.grossWeightKg) || totalNetWeight
      : grossWeightWithPackaging(totalNetWeight, packagingPercent);
    if (grossWeight < totalNetWeight) {
      warnings.push("Маршрут через Южные ворота: брутто меньше суммарного нетто. Для расчёта использован вес нетто.");
      grossWeight = totalNetWeight;
    }
    const packagingWeight = Math.max(0, grossWeight - totalNetWeight);
    let route2Shares;
    if (grossWeight <= 0 || totalNetWeight <= 0) {
      route2Shares = shares(products, "quantity");
      warnings.push("Маршрут через Южные ворота: укажите вес нетто товаров для расчёта доставки.");
    } else {
      route2Shares = netWeights.map(net =>
        (net + packagingWeight * net / totalNetWeight) / grossWeight
      );
    }

    const transportUsd = n(route2.autoFreightUsdPerKg) * grossWeight
      + n(route2.packagingPerBoxUsd) * n(route2.boxCount);
    const transportRub = route2.transportMode === "fixed" ? n(route2.fixedTransportRub) : transportUsd * n(route2.usdToYuanRate) * n(commonRate ?? route2.freightYuanToRubRate);
    const route2Shared = packagingPercent == null
      ? n(route2.deliveryToSpbRub) + n(route2.deliveryToHomeRub) + n(route2.loadersRub) + n(route2.packingRub) + n(route2.otherRub)
      : 0;

    const route2Rows = products.map((product, index) => {
      const quantity = Math.max(1, n(product.quantity));
      const netWeightKg = netWeights[index];
      const allocatedPackagingKg = totalNetWeight > 0 ? packagingWeight * netWeightKg / totalNetWeight : 0;
      const allocatedGrossWeightKg = netWeightKg + allocatedPackagingKg;
      const deliveryToGuangzhouYuan = chinaDeliveryYuan(product, "route2");
      const purchaseTotalYuan = purchaseBaseYuan(product) + deliveryToGuangzhouYuan;
      const purchaseRub = purchaseTotalYuan * n(commonRate ?? route2.purchaseYuanToRubRate);
      const allocatedTransportRub = transportRub * route2Shares[index];
      const spbDeliveryRub = n(route2.spbDeliveryRub) * route2Shares[index];
      const sharedExpensesRub = route2Shared * route2Shares[index] + spbDeliveryRub;
      const totalRub = purchaseRub + allocatedTransportRub + sharedExpensesRub;
      return {
        id: product.id,
        netWeightKg,
        allocatedPackagingKg,
        allocatedGrossWeightKg,
        allocationShare: route2Shares[index],
        deliveryToGuangzhouYuan,
        purchaseTotalYuan,
        purchaseYuanToRubRate: n(commonRate ?? route2.purchaseYuanToRubRate),
        freightYuanToRubRate: n(commonRate ?? route2.freightYuanToRubRate),
        purchaseRub,
        transportRub: allocatedTransportRub,
        transportMode: route2.transportMode,
        spbDeliveryRub,
        sharedExpensesRub,
        totalRub,
        costPerUnit: totalRub / quantity,
      };
    });

    const route2Total = route2Rows.reduce((sum, row) => sum + row.totalRub, 0);
    return { rows: route2Rows, summary: {
      totalRub: route2Total, averageCostPerUnit: route2Total / totalQuantity,
      transportRub, sharedExpensesRub: route2Shared + n(route2.spbDeliveryRub), spbDeliveryRub: n(route2.spbDeliveryRub), grossWeightKg: grossWeight,
      netWeightKg: totalNetWeight, totalQuantity,
    } };
  };
  const rostov = selectedRoute !== "route2" ? calculateRostov() : null;
  const south = selectedRoute !== "route1" ? calculateSouthGates() : null;
  const difference = rostov && south ? rostov.summary.totalRub - south.summary.totalRub : null;
  return {
    products: products.map((product, index) => ({
      ...product,
      ...(rostov && { route1: rostov.rows[index] }),
      ...(south && { route2: south.rows[index] }),
      ...(rostov && south && { differencePerUnit: rostov.rows[index].costPerUnit - south.rows[index].costPerUnit }),
    })),
    summary: {
      ...(rostov && { route1: rostov.summary }),
      ...(south && { route2: south.summary }),
      ...(difference !== null && {
        cheaperRoute: difference < 0 ? "rostov" : difference > 0 ? "south_gates" : null,
        differenceRub: Math.abs(difference),
      }),
    },
    warnings: [...new Set(warnings)],
  };
}
