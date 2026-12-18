import { canBrand } from "./plans.js";
// Custom color is decorative only; template text, price and control contrast is preserved.
export function brandingFor(row){
  if(!canBrand(row))return null;
  return {subtitle:row.brand_subtitle||null,accent:row.brand_accent||null,logo:row.brand_logo||null};
}
export function validateBranding(body){
  if(!body||typeof body!=="object"||Array.isArray(body))return null;
  const {subtitle,accent,logo}=body;
  if(subtitle!==null&&(typeof subtitle!=="string"||subtitle.length>80||/[\u0000-\u001f\u007f]/.test(subtitle)))return null;
  if(accent!==null&&(typeof accent!=="string"||!/^#[0-9a-f]{6}$/i.test(accent)))return null;
  if(logo!==null){
    if(typeof logo!=="string"||logo.length>131094||!/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(logo))return null;
    try{
      const raw=atob(logo.slice(22));
      if(raw.length<33||raw.length>98304||raw.slice(0,8)!=="\x89PNG\r\n\x1a\n"||raw.slice(12,16)!=="IHDR")return null;
      const u32=offset=>((raw.charCodeAt(offset)*256+raw.charCodeAt(offset+1))*256+raw.charCodeAt(offset+2))*256+raw.charCodeAt(offset+3);
      if(u32(8)!==13||u32(16)<1||u32(16)>256||u32(20)<1||u32(20)>256)return null;
    }catch{return null;}
  }
  return {subtitle:subtitle?.trim()||null,accent:accent?.toLowerCase()||null,logo};
}
