// Public, illustrative menu data only. Never creates tenants or records payments.
const themes={luxury:"Luxury",minimal:"Minimal",modern:"Modern",warm:"Warm",cartel:"Cartel",bistro:"Bistro"};
export const commercialPhotos=[
  "https://images.unsplash.com/photo-1792736945306-ad15bd4cc438?fm=jpg&fit=crop&w=720&h=720&q=82",
  "https://images.unsplash.com/photo-1760023570385-ee484f7076b3?fm=jpg&fit=crop&w=720&h=720&q=82",
  "https://images.unsplash.com/photo-1793195514798-e2e205f7a415?fm=jpg&fit=crop&w=720&h=720&q=82",
  "https://images.unsplash.com/photo-1467003909585-2f8a72700288?fm=jpg&fit=crop&w=720&h=720&q=82",
  "https://images.unsplash.com/photo-1775264175004-604006f6c8b0?fm=jpg&fit=crop&w=720&h=720&q=82",
  "https://images.unsplash.com/photo-1546638719-6b358411706d?fm=jpg&fit=crop&w=720&h=720&q=82"
];
const rows=[
 ["Domatesli bruschetta",390,"Popüler","Çıtır ekmek, olgun domates, fesleğen ve zeytinyağı","180 g"],
 ["Burrata",650,"Yeni","Yumuşak burrata, çeri domates ve pesto sos","220 g"],
 ["Mantarlı makarna",790,"","Kremalı sos, mantar, parmesan ve taze yeşillikler","320 g"],
 ["Somon ızgara",1190,"Popüler","Mevsim sebzeleriyle ızgara somon","280 g"],
 ["Ev yapımı limonata",290,"","Limon, nane ve hafif narenciye tatlılığı","400 ml"],
 ["Cappuccino",240,"","Espresso, süt ve yumuşak süt köpüğü","250 ml"]
];
export function commercialDemo(theme){
 if(!Object.hasOwn(themes,theme))return null;
 const dishes=rows.map((row,i)=>[...row,"/commercial-demo-photos/dish-"+(i+1)+".jpg","commercial-dish-"+(i+1),1]);
 return {restaurant:{name:"Demo — "+themes[theme],template_key:theme,currency:"₺",cart_enabled:true,analytics_level:"off"},sections:[
 {title:"Başlangıçlar",items:dishes.slice(0,2)},
 {title:"Ana yemekler",items:dishes.slice(2,4)},
 {title:"İçecekler",items:dishes.slice(4,6)}
 ]};
}
