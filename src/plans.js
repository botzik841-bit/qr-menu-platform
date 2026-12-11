// Server-side plan catalog. Prices and manual services are commercial terms,
// not automatic billing or payment processing.
const plans=Object.freeze({
  start:Object.freeze({plan_key:"start",cart_enabled:false,analytics_level:"off"}),
  business:Object.freeze({plan_key:"business",cart_enabled:true,analytics_level:"basic"}),
  premium:Object.freeze({plan_key:"premium",cart_enabled:true,analytics_level:"advanced"})
});
export function getPlan(key){return typeof key==="string"&&Object.hasOwn(plans,key)?plans[key]:null;}
export function planKey(key){return getPlan(key)?.plan_key||null;}
