'use strict';
(()=>{
  const form=document.querySelector('#unlock'),password=form.querySelector('input'),status=form.querySelector('[role=status]');
  const reveal=document.querySelector('#reveal'),submit=form.querySelector('[type=submit]');
  const text=new TextDecoder(),encoder=new TextEncoder();
  const encode=s=>encoder.encode(s);
  const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let catalogue,key;
  async function fetchBytes(path){
    const res=await fetch(path,{credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'});
    if(!res.ok)throw Error('Fichier indisponible');
    return new Uint8Array(await res.arrayBuffer());
  }
  async function open(bytes,id,gz){
    const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12),additionalData:encode(id)},key,bytes.slice(12));
    if(!gz)return raw;
    return new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }
  async function file(path){
    const item=catalogue[path];
    if(!item||!/^[a-f0-9]{32}$/.test(item.id))throw Error('Pièce absente');
    const blob=await fetchBytes('data/'+item.id.slice(0,2)+'/'+item.id+'.bin');
    return open(blob,item.id,item.gz);
  }
  const source=async name=>text.decode(await file('Explorateur/'+name));
  const types={webp:'image/webp',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',tif:'image/tiff',pdf:'application/pdf',heic:'image/heic'};
  const ext=path=>path.split('.').pop().toLowerCase();
  const filename=path=>catalogue[path].webp?path.split('/').pop().replace(/\.(png|jpg)$/i,'.webp'):path.split('/').pop();
  const mime=path=>catalogue[path].webp?'image/webp':types[ext(path)]||'application/octet-stream';
  const blobUrl=(bytes,type)=>URL.createObjectURL(new Blob([bytes],{type}));
  const asUrl=async path=>blobUrl(await file(path),mime(path));
  const canonical=(relative,base='Explorateur/index.html')=>{
    const ref=new URL(relative,'https://archive.invalid/'+base);
    if(ref.origin!=='https://archive.invalid')throw Error('Lien externe');
    return decodeURIComponent(ref.pathname.slice(1)).normalize('NFC');
  };
  function lock(){
    key=null;catalogue=null;
    document.body.replaceChildren();
    location.replace(location.pathname);
  }
  function arm(){
    let timer;
    function reset(){clearTimeout(timer);timer=setTimeout(lock,20*60*1000)}
    for(const event of ['pointerdown','keydown','wheel','touchstart','scroll'])document.addEventListener(event,reset,{passive:true,capture:true});
    reset();
    window.addEventListener('pagehide',()=>{document.body.replaceChildren();key=null;catalogue=null});
    window.addEventListener('pageshow',ev=>{if(ev.persisted)lock()});
  }

  // Les références privées ne deviennent jamais des requêtes HTTP.
  function watchImages(){
    const lazy=new IntersectionObserver(events=>{
      for(const {isIntersecting,target:img} of events){
        if(!isIntersecting)continue;
        lazy.unobserve(img);
        asUrl(canonical(img.dataset.piece)).then(url=>{
          if(img.isConnected)img.src=url;else URL.revokeObjectURL(url);
        }).catch(()=>{img.alt='Image indisponible. Rouvrez la pièce pour réessayer.'});
      }
    },{rootMargin:'350px'});
    function each(node,fn){
      if(node.nodeType!==1)return;
      if(node.matches('img[data-piece]'))fn(node);
      node.querySelectorAll('img[data-piece]').forEach(fn);
    }
    new MutationObserver(changes=>{
      for(const change of changes){
        for(const node of change.removedNodes)each(node,img=>{
          if(!img.isConnected){lazy.unobserve(img);if(img.src.startsWith('blob:'))URL.revokeObjectURL(img.src)}
        });
        for(const node of change.addedNodes)each(node,img=>{if(img.isConnected&&!img.hasAttribute('src'))lazy.observe(img)});
      }
    }).observe(document.body,{subtree:true,childList:true});
  }
  function execute(js){
    return new Promise((resolve,reject)=>{
      const tag=document.createElement('script');
      tag.src=blobUrl(js,'text/javascript');
      tag.onload=()=>{URL.revokeObjectURL(tag.src);resolve()};
      tag.onerror=reject;document.head.append(tag);
    });
  }
  function saveFile(url,name){
    const a=document.createElement('a');a.href=url;a.download=name;a.click();
  }
  const dossiers=/^Medias\/Registres\/[^/]+\/(?:suite\/)?index\.html$/;
  function library(){
    const dlg=document.createElement('dialog');
    dlg.id='files-dialog';dlg.setAttribute('aria-label','Fichiers des archives');
    document.body.append(dlg);
    const names=Object.keys(catalogue).filter(path=>!path.startsWith('Explorateur/')).sort((a,b)=>a.localeCompare(b,'fr'));
    const summary=names.filter(name=>dossiers.test(name));
    const normalize=s=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
    const stack=[];
    let query='',url='',seq=0,frame=null,figures=[];
    function release(){
      seq++;frame=null;figures=[];
      if(url){URL.revokeObjectURL(url);url=''}
    }
    function bar(title,back=false){
      release();
      dlg.innerHTML=`<div class="vault-bar">${back?'<button class="back-files" aria-label="Retour">←</button>':''}<h2>${escape(title)}</h2><button class="close-files btn light">Fermer</button></div><div class="vault-body"></div>`;
      dlg.querySelector('.close-files').onclick=()=>dlg.close();
      if(back)dlg.querySelector('.back-files').onclick=()=>{stack.pop();stack.length?view(stack.at(-1),false):list()};
      if(!dlg.open)dlg.showModal();
      dlg.scrollTop=0;
      return dlg.querySelector('.vault-body');
    }
    function list(){
      stack.length=0;
      const body=bar('Tous les fichiers');
      body.innerHTML='<div class="vault-buttons"></div><input type="search" placeholder="Nom, dossier, cote, extension…" aria-label="Rechercher un fichier"><small></small><div class="vault-rows"></div>';
      for(const name of summary){
        const b=document.createElement('button');b.className='btn light';
        b.textContent=name.endsWith('/suite/index.html')?'Suite des registres':name.split('/').at(-2).split('-')[0];b.onclick=()=>view(name);
        body.querySelector('.vault-buttons').append(b);
      }
      const input=body.querySelector('input'),rows=body.querySelector('.vault-rows');
      input.value=query;
      function display(limit=60){
        query=input.value;
        const terms=normalize(query).trim().split(/\s+/);
        const matches=names.filter(n=>terms.every(t=>normalize(n).includes(t)));
        body.querySelector('small').textContent=matches.length+' fichier(s) · Les pages de travail de l’album, les découpes et les feuillets de repérage sont en WebP. Le dépôt privé conserve les fichiers d’origine.';
        rows.innerHTML=matches.slice(0,limit).map(n=>`<button class="vault-row"><b>${escape(filename(n))}</b><small>${escape(n.slice(0,n.lastIndexOf('/')+1))}</small></button>`).join('');
        rows.querySelectorAll('button').forEach((b,i)=>b.onclick=()=>view(matches[i]));
        if(matches.length>limit){
          const more=document.createElement('button');more.className='btn more';more.textContent='Afficher la suite';
          more.onclick=()=>display(limit+100);rows.append(more);
        }
      }
      input.oninput=()=>display();display();input.focus();
    }
    function review(page,path){
      // Seuls les index locaux sont interactifs, dans un cadre sans accès à la fenêtre principale.
      const doc=new DOMParser().parseFromString(page.replaceAll('<img src="','<img data-figure="'),'text/html');
      for(const img of doc.querySelectorAll('img[data-figure]')){
        img.dataset.figure=figures.push(canonical(img.dataset.figure,path))-1;
      }
      const code=doc.querySelector('script')?.textContent||'';
      doc.querySelectorAll('script,base,iframe,object,embed,form,meta[http-equiv]').forEach(n=>n.remove());
      for(const a of [...doc.links]){
        const raw=a.getAttribute('href');
        if(raw.startsWith('#'))continue;
        a.removeAttribute('target');
        a.setAttribute('href','#');
        try{a.dataset.link=canonical(raw,path)}catch{a.removeAttribute('href')}
      }
      const bridge=`document.addEventListener('click',e=>{const a=e.target.closest('a[data-link]');if(!a)return;e.preventDefault();e.stopImmediatePropagation();parent.postMessage({open:a.dataset.link},'*')},true);
const images=[...document.querySelectorAll('img[data-figure]')];
const observer=new IntersectionObserver(events=>{
  for(const entry of events)if(entry.isIntersecting){
    observer.unobserve(entry.target);
    parent.postMessage({figure:Number(entry.target.dataset.figure)},'*');
  }
},{rootMargin:'200px'});
images.forEach(img=>observer.observe(img));
window.addEventListener('message',e=>{
  if(e.source!==parent||!(e.data?.image instanceof Blob))return;
  const img=images[e.data.figure];
  if(img)img.src=URL.createObjectURL(e.data.image);
});`;
      const script=doc.createElement('script');
      script.textContent=bridge+code;
      doc.body.append(script);
      return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; img-src blob:; form-action \'none\'; base-uri \'none\'">'+doc.documentElement.outerHTML;
    }
    async function view(path,push=true,fragment=''){
      if(!Object.hasOwn(catalogue,path))return;
      if(push)stack.push(path);
      const body=bar(filename(path),true),ticket=seq;
      body.textContent='Ouverture…';
      try{
        const data=await file(path);
        if(seq!==ticket)return;
        body.replaceChildren();
        const type=mime(path);
        url=blobUrl(data,type);
        const download=document.createElement('button');download.className='btn';download.textContent='Télécharger';
        download.onclick=()=>saveFile(url,filename(path));
        dlg.querySelector('.close-files').before(download);
        if(['image/jpeg','image/webp','image/png'].includes(type)){
          const img=new Image();img.src=url;img.alt=filename(path);
          img.onclick=()=>img.classList.toggle('actual');body.append(img);
        }else if(type==='application/pdf'||ext(path)==='html'){
          frame=document.createElement('iframe');frame.title=filename(path);
          if(type==='application/pdf')frame.src=url+fragment;
          else{
            const active=dossiers.test(path);
            frame.setAttribute('sandbox',active?'allow-scripts':'');
            const html=active?review(text.decode(data),path):text.decode(data);
            const htmlUrl=blobUrl(html,'text/html');
            frame.src=htmlUrl;
            frame.onload=()=>URL.revokeObjectURL(htmlUrl);
          }
          body.append(frame);
        }else if(['md','txt','json','jsonl','csv','ged','yaml'].includes(ext(path))){
          const pre=document.createElement('pre');pre.textContent=text.decode(data);body.append(pre);
        }else body.textContent='Téléchargez cette pièce pour la consulter dans son application d’origine.';
      }catch{if(seq===ticket)body.textContent='Cette pièce est indisponible ou son contrôle d’intégrité a échoué.'}
    }
    window.addEventListener('message',async ev=>{
      if(!frame||ev.source!==frame.contentWindow)return;
      const figure=ev.data?.figure;
      if(Number.isInteger(figure)&&figure>=0&&figure<figures.length){
        const path=figures[figure];
        if(!Object.hasOwn(catalogue,path)||mime(path)!=='image/jpeg')return;
        try{
          const image=new Blob([await file(path)],{type:'image/jpeg'});
          if(frame?.contentWindow===ev.source)ev.source.postMessage({figure,image},'*');
        }catch{/* Le lien permet de relancer directement la lecture de la pièce. */}
        return;
      }
      if(typeof ev.data?.open!=='string')return;
      if(ev.data.open.startsWith('Explorateur/'))dlg.close();
      else view(ev.data.open);
    });
    dlg.onclose=()=>{release();stack.length=0;dlg.replaceChildren()};
    dlg.onclick=e=>{if(e.target===dlg)dlg.close()};
    dlg.onkeydown=e=>e.stopPropagation();
    document.querySelector('.vault-tools .files').onclick=list;
    document.querySelector('.lock-button').onclick=ev=>{ev.stopPropagation();lock()};
    document.addEventListener('click',async ev=>{
      const a=ev.target.closest('a[data-local]');
      if(!a)return;
      ev.preventDefault();ev.stopImmediatePropagation();
      const raw=a.dataset.local;
      if(raw.startsWith('arbre.html')){navigate(8);return}
      if(raw==='index.html'){navigate(0);return}
      const path=canonical(raw);
      if(!Object.hasOwn(catalogue,path))return;
      if(!a.hasAttribute('download'))return view(path,true,raw.match(/#page=[1-9]\d*$/)?.[0]||'');
      try{
        const url=await asUrl(path);saveFile(url,filename(path));
        setTimeout(()=>URL.revokeObjectURL(url),30000);
      }catch{view(path)}
    },true);
  }
  async function start(){
    const [page,data,style,tree,geo,atlas,app,relief]=await Promise.all([
      source('index.html'),source('donnees.js'),Promise.all(['interface.css','arbre.css','atlas.css'].map(source)),
      source('arbre.js'),source('geographie.js'),source('atlas.js'),source('interface.js'),asUrl('Explorateur/shadedrelief.jpg')
    ]);
    const doc=new DOMParser().parseFromString(page,'text/html');
    globalThis.D=JSON.parse(data.trim().slice('const D='.length,-1));
    document.body.className='';
    document.body.innerHTML=doc.body.innerHTML;
    document.querySelector('.offline').outerHTML='<div class="vault-tools"><button class="files">Fichiers</button><button class="lock-button" aria-label="Verrouiller"><span>Verrouiller</span></button></div>';
    const css=document.createElement('style');css.textContent=style.join('\n');document.head.prepend(css);
    watchImages();library();arm();
    // Remplacer les attributs avant insertion, y compris les liens de téléchargement.
    const local=js=>js.replaceAll(' src="',' data-piece="').replaceAll(' href="',' href="#" data-local="');
    await execute(local(tree));await execute(geo);
    await execute(local(atlas).replace("'shadedrelief.jpg'",JSON.stringify(relief)));
    await execute(local(app));
  }
  reveal.onclick=()=>{
    password.type=password.type==='text'?'password':'text';
    reveal.textContent=password.type==='text'?'Masquer':'Afficher';
  };
  form.onsubmit=async ev=>{
    ev.preventDefault();
    if(!crypto.subtle||typeof DecompressionStream==='undefined'||window.top!==window){
      status.textContent='Ouvrez directement le lien HTTPS dans un navigateur récent.';return;
    }
    submit.disabled=true;status.className='busy';status.textContent='Ouverture des archives…';
    const secret=encode(password.value);
    password.value='';password.type='password';reveal.textContent='Afficher';
    try{
      const data=await fetchBytes('index.bin');
      const material=await crypto.subtle.importKey('raw',secret,'PBKDF2',false,['deriveKey']);
      secret.fill(0);
      key=await crypto.subtle.deriveKey({name:'PBKDF2',salt:data.slice(0,16),iterations:1000000,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['decrypt']);
      catalogue=JSON.parse(text.decode(await open(data.slice(16),'index-v1',true)));
      await start();
    }catch(error){
      secret.fill(0);key=null;catalogue=null;
      if(!form.isConnected){location.reload();return}
      submit.disabled=false;status.className='';
      status.textContent=error.name==='OperationError'?'Mot de passe incorrect ou archive modifiée.':'Ouverture impossible. Vérifiez la connexion et réessayez.';
      password.focus();
    }
  };
})();
