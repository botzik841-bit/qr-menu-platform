// Server-side plan catalog. Prices and manual services are commercial terms,
// not automatic billing or payment processing.
const plans=Object.freeze({
  start:Object.freeze({plan_key:"start",cart_enabled:false,analytics_level:"off"}),
  business:Object.freeze({plan_key:"business",cart_enabled:true,analytics_level:"basic"}),
  premium:Object.freeze({plan_key:"premium",cart_enabled:true,analytics_level:"advanced"})
});
const newOffers=Object.freeze({
 free:Object.freeze({plan_key:"free",cart_enabled:false,analytics_level:"off",dish_limit:15,branding_enabled:false,offer_version:3}),
 start:Object.freeze({plan_key:"start",cart_enabled:true,analytics_level:"off",dish_limit:100,branding_enabled:false,offer_version:3}),
 business:Object.freeze({plan_key:"business",cart_enabled:true,analytics_level:"basic",dish_limit:300,branding_enabled:true,offer_version:3}),
 premium:Object.freeze({plan_key:"premium",cart_enabled:true,analytics_level:"advanced",dish_limit:500,branding_enabled:true,offer_version:3})
});
export function rowPlan(row){return getPlan(row.offer_version===3&&row.plan_key===null?"free":row.plan_key,row.offer_version??1);}
export function dbPlanKey(plan){return plan.plan_key==="free"?null:plan.plan_key;}
export function canBrand(row){return row.plan_key==="premium"||(row.offer_version===3&&row.plan_key==="business");}
export function getPlan(key,version=1){const catalog=version===3?newOffers:version===1?plans:null;return catalog&&typeof key==="string"&&Object.hasOwn(catalog,key)?catalog[key]:null;}
export function planKey(key){return getPlan(key)?.plan_key||null;}
