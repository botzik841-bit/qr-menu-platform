// Public, illustrative menu data only. Never creates tenants or records payments.
const themes={luxury:"Luxury",minimal:"Minimal",modern:"Modern",warm:"Warm",cartel:"Cartel"};
export const commercialPhotos=[
  "https://images.unsplash.com/photo-1792736945306-ad15bd4cc438?auto=format&fit=crop&w=720&h=720&q=82",
  "https://images.unsplash.com/photo-1760023570385-ee484f7076b3?auto=format&fit=crop&w=720&h=720&q=82",
  "https://images.unsplash.com/photo-1473093295043-cdd812d0e601?auto=format&fit=crop&w=720&h=720&q=82",
  "https://images.unsplash.com/photo-1467003909585-2f8a72700288?auto=format&fit=crop&w=720&h=720&q=82",
  "https://images.unsplash.com/photo-1513558161293-cdaf765ed2fd?auto=format&fit=crop&w=720&h=720&q=82",
  "https://images.unsplash.com/photo-1570968915860-54d5c301fa9f?auto=format&fit=crop&w=720&h=720&q=82"
];
const rows=[
 ["Брускетта с томатами",390,"Популярное","Хрустящий хлеб, спелые томаты, базилик и оливковое масло","180 г"],
 ["Буррата",650,"Новинка","Нежная буррата, томаты черри и соус песто","220 г"],
 ["Паста с грибами",790,"","Сливочный соус, шампиньоны, пармезан и свежая зелень","320 г"],
 ["Стейк из лосося",1190,"Популярное","Лосось на гриле с сезонными овощами","280 г"],
 ["Домашний лимонад",290,"","Лимон, мята и лёгкая цитрусовая сладость","400 мл"],
 ["Капучино",240,"","Эспрессо и молоко с нежной пеной","250 мл"]
];
export function commercialDemo(theme){
 if(!Object.hasOwn(themes,theme))return null;
 const dishes=rows.map((row,i)=>[...row,"/commercial-demo-photos/dish-"+(i+1)+".jpg","commercial-dish-"+(i+1),1]);
 return {restaurant:{name:"Демо — "+themes[theme],template_key:theme,currency:"₽",cart_enabled:true,analytics_level:"off"},sections:[
 {title:"Закуски",items:dishes.slice(0,2)},
 {title:"Основные блюда",items:dishes.slice(2,4)},
 {title:"Напитки",items:dishes.slice(4,6)}
 ]};
}
