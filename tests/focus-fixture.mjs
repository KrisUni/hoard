// The DOM shim lacks image decoding and canvas. Exercise real application event
// handlers with supplied image dimensions. Raster output has separate tests.
export function installFocusFixture(window, document, dispatch) {
  const create = document.createElement.bind(document);
  const el = window.HTMLElement.prototype;
  el.showModal = function(){ this.setAttribute('open',''); this.open=true; };
  el.close = function(){ this.removeAttribute('open'); this.open=false; dispatch(this,'close'); };
  Object.getPrototypeOf(create('canvas')).getContext = function() {
    return new Proxy({canvas:this, createLinearGradient:()=>({addColorStop(){}})}, {get:(target,key) => target[key] || (()=>{})});
  };
  let asset;
  document.createElement = (tag,...args) => {
    const node = create(tag,...args);
    if (tag === 'img') asset=node;
    return node;
  };
  globalThis.cancelAnimationFrame=clearTimeout;
  return (width, height) => {
    Object.defineProperties(asset,{naturalWidth:{value:width},naturalHeight:{value:height}});
    dispatch(asset,'load');
    return asset.getAttribute('src');
  };
}
