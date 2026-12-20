// STEEL MEN: Crew - [C160] textures the map GLBs keep outside the file (models/rts/map/textures/mo8, rocks): one
// THREE.Texture per URL for all GLBs and detail levels, its image fetched only when a drawn material asks for it
// (MapAtlasMaterials). Without this every GLB would decode its own copy of ten 2048 / 4096 px pictures.
//
//   const shared = new SharedTextures('models/rts/map/textures/');
//   loader.register((parser) => shared.plugin(parser));   // GLTFLoader; other textures load as usual
//   requestSharedTexture(texture, maxSize);               // Promise, resolved also after a failure (logged)
//   shared.dispose();
import * as THREE from 'three';

const PLUGIN_NAME = 'CREW_shared_textures';

/** The picture no larger than maxSize px (a canvas when it had to be scaled down) */
function fitImage(image, maxSize) {
  const w = image.width, h = image.height;
  const k = maxSize / Math.max(w, h);
  if (!(k < 1)) return image;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * k));
  canvas.height = Math.max(1, Math.round(h * k));
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Starts loading a shared texture (once; the first caller's maxSize counts). Any other texture: resolved at once. */
export function requestSharedTexture(texture, maxSize = Infinity) {
  const load = texture?.userData?.requestShared;
  return load ? load(maxSize) : Promise.resolve();
}

export class SharedTextures {
  #byUrl = new Map();   // url -> texture
  #loader = new THREE.ImageLoader();
  #dir;
  #alias;
  #disposed = false;

  /**
   * @param {string} dir  part of the URL that marks a shared texture (the map texture folder)
   * @param {object} [alias]  { file name: the file (same folder) loaded in its place }
   */
  constructor(dir, alias = {}) { this.#dir = dir; this.#alias = alias; }

  /** GLTFLoader plugin: answers for external textures under the folder, null (= the loader's own way) for the rest */
  plugin(parser) {
    return {
      name: PLUGIN_NAME,
      loadTexture: (index) => {
        const def = parser.json.textures[index];
        const uri = parser.json.images?.[def.source]?.uri;
        if (!uri || uri.startsWith('data:')) return null;
        let url = new URL(uri, new URL(parser.options.path, document.baseURI)).href;
        if (!url.includes(this.#dir)) return null;
        const file = url.slice(url.lastIndexOf('/') + 1);
        if (this.#alias[file]) url = url.slice(0, -file.length) + this.#alias[file];
        const texture = this.#get(url);
        parser.associations.set(texture, { textures: index });
        return Promise.resolve(texture);
      },
    };
  }

  #get(url) {
    let t = this.#byUrl.get(url);
    if (t) return t;
    t = new THREE.Texture();
    t.name = url.slice(url.lastIndexOf('/') + 1);
    t.flipY = false;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    let job = null;
    t.userData.requestShared = (maxSize) => {
      job ??= this.#loader.loadAsync(url).then((image) => {
        if (this.#disposed) return;
        t.image = fitImage(image, maxSize);
        t.needsUpdate = true;
      }).catch(() => console.warn(`[map] texture ${url} failed`));
      return job;
    };
    this.#byUrl.set(url, t);
    return t;
  }

  dispose() {
    this.#disposed = true;
    for (const t of this.#byUrl.values()) t.dispose();
    this.#byUrl.clear();
  }
}
