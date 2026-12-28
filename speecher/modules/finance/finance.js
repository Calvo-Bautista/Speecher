const $=id=>document.getElementById(id);const v=id=>($(id)?.value||"").trim();
const staticIds=["r_o_cuotas","r_o_cuota","r_o_cftea","r_o_dia","r_o_out","r_v_nombre","r_v_cuotas","r_v_cuota","r_v_cftea","r_v_dia","r_v_caja","r_visa_num","r_visa_deuda","r_master_num","r_master_deuda","r_cc_num","r_cc_sub","r_cc_deuda","r_total","r_primera","r_ult_mes","r_ult_anio","r_primer_venc","r_emerix_tna","r_emerix_ingresos","r_v_out","s_o_cuotas","s_o_cuota","s_o_tna","s_o_cftea","s_o_out","s_v_nombre","s_v_cuotas","s_v_cuota","s_v_tna","s_v_cftea","s_v_dia","s_visa_num","s_visa_deuda","s_master_num","s_master_deuda","s_total","s_primera","s_primer_venc","s_caja","s_subcuenta","s_v_out"];
let refiLoans=[];let reestruLoans=[];let activeMode="refi";let activePhase="oferta";let saveTimer=null;
function money(x){if(!x)return"$$";let raw=x.replace(/\$/g,"").replace(/\s/g,"");if(/^\d{1,3}(\.\d{3})*(,\d+)?$/.test(raw))return"$"+raw;raw=raw.replace(/\./g,"").replace(",",".");const n=Number(raw);if(Number.isNaN(n))return x.startsWith("$")?x:"$"+x;return"$"+n.toLocaleString("es-AR",{minimumFractionDigits:0,maximumFractionDigits:2})}
function escapeHtml(x){return String(x).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;")}
function makeId(){return Date.now().toString(36)+Math.random().toString(36).slice(2,7)}
function status(id,text){$(id).textContent=text;setTimeout(()=>{if($(id).textContent===text)$(id).textContent=""},1800)}
function showPanel(){document.querySelectorAll(".mode-btn").forEach(b=>b.classList.toggle("active",b.dataset.mode===activeMode));document.querySelectorAll(".phase-tab").forEach(b=>b.classList.toggle("active",b.dataset.phase===activePhase));document.querySelectorAll(".panel").forEach(p=>p.classList.remove("active"));$(`${activeMode}-${activePhase}`).classList.add("active");if(activePhase==="venta")copyOfferToSale(activeMode);saveState()}

document.querySelectorAll(".mode-btn").forEach(b=>b.addEventListener("click",()=>{activeMode=b.dataset.mode;showPanel()}));
document.querySelectorAll(".phase-tab").forEach(b=>b.addEventListener("click",()=>{activePhase=b.dataset.phase;showPanel()}));

function renderLoans(type){const isR=type==="refi";const arr=isR?refiLoans:reestruLoans;const container=$(isR?"rLoans":"sLoans");container.innerHTML="";arr.forEach((loan,i)=>{const row=document.createElement("div");row.className="loan-row";row.innerHTML=`<div class="loan-head"><div class="loan-title">Préstamo ${i+1}</div><button class="remove-loan" data-id="${loan.id}">Quitar</button></div><div class="grid"><div><label>Nro operación</label><input class="loan-number" data-id="${loan.id}" value="${escapeHtml(loan.numero||"")}"></div>${isR?"":`<div><label>Fecha de alta</label><input class="loan-date" data-id="${loan.id}" placeholder="DD/MM/AAAA" value="${escapeHtml(loan.fecha||"")}"></div>`}<div class="${isR?"":"full"}"><label>Deuda</label><input class="loan-debt" data-id="${loan.id}" value="${escapeHtml(loan.deuda||"")}"></div></div>`;container.appendChild(row)});
container.querySelectorAll(".remove-loan").forEach(btn=>btn.addEventListener("click",()=>{if(isR)refiLoans=refiLoans.filter(x=>x.id!==btn.dataset.id);else reestruLoans=reestruLoans.filter(x=>x.id!==btn.dataset.id);renderLoans(type);saveState()}));
container.querySelectorAll(".loan-number").forEach(inp=>inp.addEventListener("input",()=>{const a=isR?refiLoans:reestruLoans;const l=a.find(x=>x.id===inp.dataset.id);if(l)l.numero=inp.value;saveDebounced()}));
container.querySelectorAll(".loan-debt").forEach(inp=>inp.addEventListener("input",()=>{const a=isR?refiLoans:reestruLoans;const l=a.find(x=>x.id===inp.dataset.id);if(l)l.deuda=inp.value;saveDebounced()}));
container.querySelectorAll(".loan-date").forEach(inp=>inp.addEventListener("input",()=>{const l=reestruLoans.find(x=>x.id===inp.dataset.id);if(l)l.fecha=inp.value;saveDebounced()}))}
function addLoan(type){const obj={id:makeId(),numero:"",deuda:""};if(type==="reestru")obj.fecha="";if(type==="refi")refiLoans.push(obj);else reestruLoans.push(obj);renderLoans(type);saveState()}
$("rAddLoan").addEventListener("click",()=>addLoan("refi"));$("sAddLoan").addEventListener("click",()=>addLoan("reestru"));

function copyOfferToSale(type){if(type==="refi"){if(v("r_o_cuotas"))$("r_v_cuotas").value=v("r_o_cuotas");if(v("r_o_cuota"))$("r_v_cuota").value=v("r_o_cuota");if(v("r_o_cftea"))$("r_v_cftea").value=v("r_o_cftea");if(v("r_o_dia"))$("r_v_dia").value=v("r_o_dia")}else{if(v("s_o_cuotas"))$("s_v_cuotas").value=v("s_o_cuotas");if(v("s_o_cuota"))$("s_v_cuota").value=v("s_o_cuota");if(v("s_o_tna"))$("s_v_tna").value=v("s_o_tna");if(v("s_o_cftea"))$("s_v_cftea").value=v("s_o_cftea")}}


function normalizeEmerixText(x){return String(x||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toUpperCase()}
function parseAnyNumber(x){
  let raw=String(x||"").replace(/[^0-9,.-]/g,"");
  if(!raw)return null;
  const negative=raw.startsWith("-");
  raw=raw.replace(/-/g,"");
  const commaPositions=[...raw.matchAll(/,/g)].map(m=>m.index);
  const dotPositions=[...raw.matchAll(/\./g)].map(m=>m.index);
  let decimalSep=null;
  if(commaPositions.length&&dotPositions.length){
    decimalSep=commaPositions.at(-1)>dotPositions.at(-1)?",":".";
  }else{
    const sep=commaPositions.length?",":dotPositions.length?".":null;
    if(sep){
      const last=raw.lastIndexOf(sep),digitsAfter=raw.length-last-1,count=sep===","?commaPositions.length:dotPositions.length;
      if(digitsAfter===1||digitsAfter===2||digitsAfter===4)decimalSep=sep;
      else if(count===1&&digitsAfter>0&&digitsAfter<3)decimalSep=sep;
    }
  }
  let normalized;
  if(decimalSep){
    const last=raw.lastIndexOf(decimalSep);
    const integer=raw.slice(0,last).replace(/[.,]/g,"");
    const decimals=raw.slice(last+1).replace(/[.,]/g,"");
    normalized=integer+(decimals?"."+decimals:"");
  }else{
    normalized=raw.replace(/[.,]/g,"");
  }
  if(negative)normalized="-"+normalized;
  const n=Number(normalized);return Number.isFinite(n)?n:null;
}
function emerixMoney(x){const n=parseAnyNumber(x);return n===null?String(x||""):"$"+n.toLocaleString("es-AR",{minimumFractionDigits:2,maximumFractionDigits:2})}
function emerixRate(x){const n=parseAnyNumber(x);return n===null?String(x||""):n.toLocaleString("es-AR",{minimumFractionDigits:0,maximumFractionDigits:4})}
function normalizeEmerixDate(x){
  const m=String(x||"").trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if(!m)return String(x||"").trim();
  return `${m[1].padStart(2,"0")}/${m[2].padStart(2,"0")}/${m[3]}`;
}
function lastInstallment(firstDate,installments){
  const m=String(firstDate||"").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);const q=Number(installments);
  if(!m||!Number.isInteger(q)||q<1)return null;
  const d=new Date(Date.UTC(Number(m[3]),Number(m[2])-1,Number(m[1])));d.setUTCMonth(d.getUTCMonth()+q-1);
  const months=["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
  return{mes:months[d.getUTCMonth()],anio:String(d.getUTCFullYear())};
}
async function importFromEmerix(statusId){
  const buttons=[$("r_import_emerix_offer"),$("r_import_emerix_sale")].filter(Boolean);buttons.forEach(b=>{b.disabled=true;b.textContent="Buscando Emerix..."});
  try{
    const tabs=await chrome.tabs.query({});
    const matches=tabs.filter(t=>{const u=(t.url||"").toLowerCase();return u.includes("/tandem/operacional/ficha/refinanciaciones/refinanciacion.aspx")||(u.includes("/tandem/")&&u.includes("refinanciacion"));});
    if(!matches.length)throw new Error("No encontré abierta la ventana de refinanciación de Emerix.");
    matches.sort((a,b)=>(b.lastAccessed||0)-(a.lastAccessed||0));
    const tab=matches[0],url=new URL(tab.url),origin=`${url.protocol}//${url.host}/*`;
    let allowed=await chrome.permissions.contains({origins:[origin]});
    if(!allowed)allowed=await chrome.permissions.request({origins:[origin]});
    if(!allowed)throw new Error("Speecher necesita permiso para leer la ventana de Emerix. El permiso fue rechazado.");
    const results=await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>{
      const firstVal=(ids)=>{for(const id of ids){const el=document.getElementById(id);if(el&&String(el.value||"").trim()!=="")return String(el.value).trim()}return""};
      const firstSelectVal=(ids)=>{for(const id of ids){const el=document.getElementById(id);if(el)return String(el.value||"").trim()}return""};
      const firstSelectedText=(ids)=>{for(const id of ids){const el=document.getElementById(id);if(el){const opt=el.options?.[el.selectedIndex];return String(opt?.textContent||"").trim()}}return""};
      const rows=[...document.querySelectorAll("tr.GridRow_Tandem, tr.GridAltRow_Tandem")].map(row=>{
        const cells=row.querySelectorAll("td"),checkbox=row.querySelector('input[type="checkbox"]');
        if(!checkbox?.checked||cells.length<7)return null;
        return{producto:cells[1]?.textContent.trim()||"",descripcion:cells[2]?.textContent.trim()||"",deuda:cells[6]?.textContent.trim()||""};
      }).filter(Boolean);
      const cajaTexto=firstSelectedText(["Simulador_CBO_CAJA_AHORRO"]);
      const cajaMatch=cajaTexto.match(/\b\d{3}-\d{6,12}-\d{3}\b/)||cajaTexto.match(/\b\d{3}-\d+-\d{3}\b/);
      const refiTitle=String(
        document.getElementById("Simulador_tituloPagina_lblTitulo")?.textContent ||
        document.getElementById("tituloPagina_lblTitulo")?.textContent ||
        ""
      )
        .replace(/\s+/g," ")
        .trim();

      // El título de Refi puede incluir estados intermedios, por ejemplo:
      // "Refinanciaciones - Nueva Human Chat - APELLIDO, NOMBRE".
      // El nombre del cliente es siempre el último segmento separado por " - ".
      const refiTitleParts=refiTitle.split(/\s+-\s+/).map(part=>part.trim()).filter(Boolean);
      const nombreRefi=(refiTitleParts.length>1?refiTitleParts.at(-1):refiTitle).trim();

      return{
        version:document.getElementById("Simulador_TXT_CANT_CUOTAS_text")?"Simulador V2":"Legacy",
        nombre:nombreRefi,
        tna:firstVal(["Simulador_TXT_TASA_text","cntPautas_TXT_TASA_text"]),
        cuotas:firstVal(["Simulador_TXT_CANT_CUOTAS_text","cntPautas_TXT_CANT_CUOTAS_text"]),
        dia:firstSelectVal(["Simulador_cbo_dia_venci","cntPautas_cbo_dia_venci"]),
        cuota:firstVal(["Simulador_TXT_CUOTA_text","cntPautas_TXT_CUOTA_text"]),
        primerVenc:firstVal(["Simulador_TXT_FECHA_1_VENCIMIENTO","cntPautas_TXT_FECHA_1_VENCIMIENTO_dateInput_text"]),
        cftea:firstVal(["Simulador_txtCFT_text","cntPautas_txtCFT_text"]),
        ingresos:firstVal(["Simulador_txtIngresos_text","cntPautas_txtIngresos_text"]),
        neto:firstVal(["Simulador_TXT_NETO_REFINANCIAR_text","cntPautas_TXT_NETO_REFINANCIAR_text"]),
        caja:cajaMatch?.[0]||"",
        productos:rows
      };
    }});
    const data=results?.[0]?.result;
    if(!data)throw new Error("Emerix respondió, pero no pude leer los campos de la refinanciación.");
    if(!data.cuotas&&!data.cuota&&!data.cftea&&!data.neto)throw new Error("Encontré Emerix, pero no reconocí el formulario de refinanciación actual.");

    const cuota=emerixMoney(data.cuota),neto=emerixMoney(data.neto),ingresos=emerixMoney(data.ingresos),cftea=emerixRate(data.cftea),tna=emerixRate(data.tna),primerVenc=normalizeEmerixDate(data.primerVenc);
    if(data.nombre)$("r_v_nombre").value=data.nombre;
    if(data.cuotas){$("r_o_cuotas").value=data.cuotas;$("r_v_cuotas").value=data.cuotas}
    if(cuota){$("r_o_cuota").value=cuota;$("r_v_cuota").value=cuota;$("r_primera").value=cuota}
    if(cftea){$("r_o_cftea").value=cftea;$("r_v_cftea").value=cftea}
    if(data.dia&&data.dia!=="0"){$("r_o_dia").value=data.dia;$("r_v_dia").value=data.dia}
    if(primerVenc)$("r_primer_venc").value=primerVenc;
    if(neto)$("r_total").value=neto;
    if(data.caja)$("r_v_caja").value=data.caja;
    $("r_emerix_tna").value=tna||"";$("r_emerix_ingresos").value=ingresos||"";
    const last=lastInstallment(primerVenc,data.cuotas);if(last){$("r_ult_mes").value=last.mes;$("r_ult_anio").value=last.anio}

    // Importar solo productos marcados en Emerix. Se limpian los productos importables anteriores para no mezclar clientes.
    refiLoans=[];$("r_visa_deuda").value="";$("r_master_deuda").value="";
    let visas=0,masters=0;
    for(const p of data.productos||[]){
      const desc=normalizeEmerixText(p.descripcion),deuda=emerixMoney(p.deuda);
      if(desc.includes("PRESTAMOS PERSONALES"))refiLoans.push({id:makeId(),numero:p.producto,deuda});
      else if(desc.includes("VISA")){visas++;if(visas===1){$("r_visa_deuda").value=deuda}}
      else if(desc.includes("MASTER")){masters++;if(masters===1){$("r_master_deuda").value=deuda}}
    }
    renderLoans("refi");saveState();
    const parts=[data.version?data.version:null,data.nombre?data.nombre:null,data.cuotas?`${data.cuotas} cuotas`:null,data.caja?`CA ${data.caja}`:null,refiLoans.length?`${refiLoans.length} préstamo${refiLoans.length===1?"":"s"}`:null,visas?`${visas} Visa`:null,masters?`${masters} Mastercard`:null].filter(Boolean);
    let msg=`Importado desde Emerix${parts.length?": "+parts.join(" · "):""}.`;
    if(visas>1||masters>1)msg+=" Se detectaron varias tarjetas de la misma marca: revisá las deudas antes de generar.";
    if(visas||masters)msg+=" Si corresponde, completá manualmente el Número de cuenta de la tarjeta de crédito.";
    if(!data.caja)msg+=" Si corresponde, completá manualmente la Caja de ahorro c/subcuenta.";
    status(statusId,msg);status("r_o_status",msg);status("r_import_status",msg);
  }catch(e){
    const msg=e?.message||String(e);status(statusId,msg);alert(msg);
  }finally{buttons.forEach(b=>{b.disabled=false;b.textContent=b.id.includes("offer")?"↻ Importar desde Emerix":"↻ Importar / actualizar desde Emerix"})}
}


async function importReestruFromEmerix(statusId){
  const buttons=[$("s_import_emerix_offer"),$("s_import_emerix_sale")].filter(Boolean);
  buttons.forEach(b=>{b.disabled=true;b.textContent="Buscando Emerix..."});
  try{
    const tabs=await chrome.tabs.query({});
    const matches=tabs.filter(t=>{
      const u=(t.url||"").toLowerCase();
      return u.includes("/tandem/")&&(u.includes("reestruct")||u.includes("reestru"));
    });

    if(!matches.length)throw new Error("No encontré abierta la ventana de reestructuración de Emerix.");

    matches.sort((a,b)=>(b.lastAccessed||0)-(a.lastAccessed||0));
    const tab=matches[0],url=new URL(tab.url),origin=`${url.protocol}//${url.host}/*`;

    let allowed=await chrome.permissions.contains({origins:[origin]});
    if(!allowed)allowed=await chrome.permissions.request({origins:[origin]});
    if(!allowed)throw new Error("Speecher necesita permiso para leer la ventana de Emerix. El permiso fue rechazado.");

    const results=await chrome.scripting.executeScript({
      target:{tabId:tab.id},
      func:()=>{
        const val=id=>String(document.getElementById(id)?.value||"").trim();

        /*
          Reestructuración usa una grilla distinta a Refinanciación:
          - no necesariamente tiene checkbox;
          - producto: td[0]
          - descripción: td[1]
          - deuda total: LabelDeudaTotalValue / td[3]
          - deuda actualizada: LabelDeudaActualizadaValue / td[5]

          Priorizamos deuda actualizada porque es el valor de deuda vigente
          mostrado por el simulador.
        */
        const rowSelector = [
          'tr[id^="Simulador_tblCuentas_ctl00__"]',
          '#Simulador_tblCuentas tr.GridRow_Tandem',
          '#Simulador_tblCuentas tr.GridAltRow_Tandem'
        ].join(",");

        const uniqueRows=[...new Set([...document.querySelectorAll(rowSelector)])];

        const productos=uniqueRows.map(row=>{
          const cells=row.querySelectorAll("td");
          if(cells.length<2)return null;

          // Si alguna variante futura agrega checkbox, respetamos su selección.
          const checkbox=row.querySelector('input[type="checkbox"]');
          if(checkbox && !checkbox.checked)return null;

          const producto=String(cells[0]?.textContent||"").trim();
          const descripcion=String(cells[1]?.textContent||"").trim();

          const deudaActualizada =
            row.querySelector('[id$="LabelDeudaActualizadaValue"]')?.textContent?.trim() ||
            String(cells[5]?.textContent||"").trim();

          const deudaTotal =
            row.querySelector('[id$="LabelDeudaTotalValue"]')?.textContent?.trim() ||
            String(cells[3]?.textContent||"").trim();

          const deuda=deudaActualizada || deudaTotal;

          if(!producto && !descripcion)return null;

          return{
            producto,
            descripcion,
            deuda,
            deudaTotal,
            deudaActualizada
          };
        }).filter(Boolean);

        const reestruTitle=String(document.getElementById("Simulador_tituloPagina_lblTitulo")?.textContent||"")
          .replace(/\s+/g," ")
          .trim();

        let nombreReestru=reestruTitle
          .replace(/^Reestructuraci[oó]n\s*-\s*Nueva Human Chat\s*-\s*/i,"")
          .trim();

        // Fallback si el texto intermedio cambia pero se mantiene el último " - Nombre".
        if(nombreReestru===reestruTitle && reestruTitle.includes(" - ")){
          nombreReestru=reestruTitle.split(/\s+-\s+/).at(-1)?.trim()||"";
        }

        return{
          nombre:nombreReestru,
          tna:val("Simulador_TXT_TASA_text"),
          cuotas:val("Simulador_TXT_CANT_CUOTAS_text"),
          cuota:val("Simulador_TXT_CUOTA_text"),
          primerVenc:val("Simulador_TXT_FECHA_1_VENCIMIENTO"),
          cftea:val("Simulador_txtCFT_text"),
          neto:val("Simulador_TXT_NETO_REFINANCIAR_text"),
          productos
        };
      }
    });

    const data=results?.[0]?.result;
    if(!data)throw new Error("Emerix respondió, pero no pude leer los campos de la reestructuración.");

    if(!data.cuotas&&!data.cuota&&!data.tna&&!data.cftea&&!data.neto){
      throw new Error("Encontré Emerix, pero no reconocí el formulario de reestructuración actual.");
    }

    const cuota=emerixMoney(data.cuota);
    const tna=emerixRate(data.tna);
    const cftea=emerixRate(data.cftea);
    const neto=emerixMoney(data.neto);
    const primerVenc=normalizeEmerixDate(data.primerVenc);

    if(data.nombre)$("s_v_nombre").value=data.nombre;

    if(data.cuotas){
      $("s_o_cuotas").value=data.cuotas;
      $("s_v_cuotas").value=data.cuotas;
    }

    if(cuota){
      $("s_o_cuota").value=cuota;
      $("s_v_cuota").value=cuota;
      $("s_primera").value=cuota;
    }

    if(tna){
      $("s_o_tna").value=tna;
      $("s_v_tna").value=tna;
    }

    if(cftea){
      $("s_o_cftea").value=cftea;
      $("s_v_cftea").value=cftea;
    }

    if(neto){
      $("s_total").value=neto;
    }

    if(primerVenc){
      $("s_primer_venc").value=primerVenc;
      const day=primerVenc.split("/")[0];
      if(day)$("s_v_dia").value=String(Number(day));
    }

    /*
      El Número de cuenta de las tarjetas NO se importa:
      debe completarse manualmente cuando corresponda.

      La fecha de alta de préstamos sigue manual porque este DOM no la expone.
    */
    reestruLoans=[];
    $("s_visa_deuda").value="";
    $("s_master_deuda").value="";

    let visas=0,masters=0;

    for(const p of data.productos||[]){
      const desc=normalizeEmerixText(p.descripcion);
      const deuda=emerixMoney(p.deuda);

      if(desc.includes("PRESTAMOS PERSONALES")){
        reestruLoans.push({
          id:makeId(),
          numero:p.producto,
          deuda,
          fecha:""
        });
      }else if(desc.includes("VISA")){
        visas++;
        if(visas===1)$("s_visa_deuda").value=deuda;
      }else if(desc.includes("MASTER")){
        masters++;
        if(masters===1)$("s_master_deuda").value=deuda;
      }
    }

    renderLoans("reestru");
    saveState();

    const parts=[
      data.nombre?data.nombre:null,
      data.cuotas?`${data.cuotas} cuotas`:null,
      primerVenc?`1° venc. ${primerVenc}`:null,
      neto?`total ${neto}`:null,
      reestruLoans.length?`${reestruLoans.length} préstamo${reestruLoans.length===1?"":"s"}`:null,
      visas?`${visas} Visa`:null,
      masters?`${masters} Mastercard`:null
    ].filter(Boolean);

    let msg=`Importado desde Reestructuración Emerix${parts.length?": "+parts.join(" · "):""}.`;
    if(!data.nombre)msg+=" No se pudo detectar el nombre del cliente en el título de Emerix.";
    msg+=" Caja de ahorro y Subcuenta se completan manualmente solo cuando correspondan.";

    if(visas||masters){
      msg+=" Si corresponde, completá manualmente el Número de cuenta de la tarjeta de crédito.";
    }

    if(reestruLoans.length){
      msg+=" Fecha de alta de cada préstamo: completar manualmente.";
    }

    status(statusId,msg);
    status("s_o_status",msg);
    status("s_import_status",msg);

  }catch(e){
    const msg=e?.message||String(e);
    status(statusId,msg);
    alert(msg);
  }finally{
    buttons.forEach(b=>{
      b.disabled=false;
      b.textContent=b.id.includes("offer")
        ?"↻ Importar desde Emerix"
        :"↻ Importar / actualizar desde Emerix";
    });
  }
}

function genRefiOffer(){const r=SpeecherSpeeches.generate("REFI_OFERTA");$("r_o_out").value=r.text;saveState();status("r_o_status","Ofrecimiento generado y guardado."+SpeecherSpeeches.statusNote(r))}
function genRefiSale(){copyOfferToSale("refi");const r=SpeecherSpeeches.generate("REFI_VENTA");$("r_v_out").value=r.text;saveState();status("r_v_status","Speech de venta generado y guardado."+SpeecherSpeeches.statusNote(r))}

function genReestruOffer(){const r=SpeecherSpeeches.generate("REESTRU_OFERTA");$("s_o_out").value=r.text;saveState();status("s_o_status","Ofrecimiento generado y guardado."+SpeecherSpeeches.statusNote(r))}
function genReestruSale(){copyOfferToSale("reestru");const r=SpeecherSpeeches.generate("REESTRU_VENTA");$("s_v_out").value=r.text;saveState();status("s_v_status","Speech de reestructuración generado y guardado."+SpeecherSpeeches.statusNote(r))}

async function copiar(outId,btnId,statusId){if(!v(outId))return;await navigator.clipboard.writeText($(outId).value);const b=$(btnId),old=b.textContent;b.textContent="Copiado ✓";status(statusId,"Copiado al portapapeles.");setTimeout(()=>b.textContent=old,1200)}
async function insertar(texto,statusId){
  if(!texto)return;

  try{
    const allTabs=await chrome.tabs.query({});
    const connectCandidates=allTabs.filter(t=>{
      const u=(t.url||"").toLowerCase();
      const title=(t.title||"").toLowerCase();
      return (
        u.includes(".my.connect.aws") ||
        u.includes("amazonconnect") ||
        (u.includes("connect.aws") && !u.startsWith("chrome-extension://")) ||
        title.includes("amazon connect")
      );
    });

    // Priorizamos el Connect más recientemente usado.
    connectCandidates.sort((a,b)=>(b.lastAccessed||0)-(a.lastAccessed||0));
    let tab=connectCandidates[0];

    // Fallback: pestaña activa que no sea la propia extensión.
    if(!tab){
      const activeTabs=await chrome.tabs.query({active:true,currentWindow:true});
      tab=activeTabs.find(t=>!(t.url||"").startsWith("chrome-extension://"));
    }

    if(!tab)throw new Error("No encontré una pestaña abierta de Amazon Connect.");

    // Desde el dashboard completo ya no contamos con activeTab sobre Connect.
    // Pedimos permiso únicamente para el origen de esa instancia cuando se usa Insertar.
    if(tab.url){
      const u=new URL(tab.url);
      if(u.protocol==="http:"||u.protocol==="https:"){
        const origin=`${u.protocol}//${u.host}/*`;
        let allowed=await chrome.permissions.contains({origins:[origin]});
        if(!allowed)allowed=await chrome.permissions.request({origins:[origin]});
        if(!allowed)throw new Error("Speecher necesita permiso para insertar el mensaje en Amazon Connect.");
      }
    }

    const resultados=await chrome.scripting.executeScript({
      target:{tabId:tab.id,allFrames:true},
      args:[texto],
      func:(texto)=>{
        const visible=el=>{
          if(!el||!el.getBoundingClientRect)return false;
          const r=el.getBoundingClientRect(),s=getComputedStyle(el);
          return r.width>0&&r.height>0&&s.visibility!=="hidden"&&s.display!=="none";
        };

        const editable=el=>{
          if(!el)return false;
          return el.matches?.("textarea,input[type='text'],input:not([type]),[contenteditable='true'],[role='textbox']")||!!el.isContentEditable;
        };

        const walkRoots=root=>{
          const roots=[];
          const visit=node=>{
            if(!node?.querySelectorAll)return;
            roots.push(node);
            node.querySelectorAll("*").forEach(el=>{
              if(el.shadowRoot)visit(el.shadowRoot);
            });
          };
          visit(root);
          return roots;
        };

        const roots=walkRoots(document);
        let connect=null;

        // Selectores estructurales de Amazon Connect Customer Workspace.
        // No dependen del idioma ni de clases CSS generadas dinámicamente.
        const connectSelectors=[
          '[data-testid="chat-composer"] textarea[data-node-id="ccp-chat-composer-editor"]',
          'textarea[data-node-id="ccp-chat-composer-editor"]',
          '[data-testid="chat-composer"] textarea'
        ];

        for(const selector of connectSelectors){
          for(const root of roots){
            const found=[...root.querySelectorAll(selector)].find(visible);
            if(found){
              connect=found;
              break;
            }
          }
          if(connect)break;
        }

        // Fallback genérico por si Connect cambia la estructura en una versión futura.
        let candidatos=[];
        for(const root of roots){
          candidatos.push(...root.querySelectorAll("textarea,input[type='text'],input:not([type]),[contenteditable='true'],[role='textbox']"));
        }
        candidatos=[...new Set(candidatos)].filter(el=>editable(el)&&visible(el));

        let activo=document.activeElement;
        while(activo?.shadowRoot?.activeElement)activo=activo.shadowRoot.activeElement;

        const el=connect||(editable(activo)&&visible(activo)?activo:null)||candidatos.at(-1);
        if(!el)return {inserted:false,reason:"not-found"};

        el.focus();

        try{
          if(el.isContentEditable||el.getAttribute?.("contenteditable")==="true"){
            const sel=window.getSelection();
            if(sel){
              sel.removeAllRanges();
              const range=document.createRange();
              range.selectNodeContents(el);
              range.collapse(false);
              sel.addRange(range);
            }
            document.execCommand("insertText",false,texto);
            el.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:"insertText",data:texto}));
          }else{
            const proto=el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
            const setter=Object.getOwnPropertyDescriptor(proto,"value")?.set;
            const start=typeof el.selectionStart==="number"?el.selectionStart:(el.value||"").length;
            const end=typeof el.selectionEnd==="number"?el.selectionEnd:start;
            const actual=el.value||"";
            const nuevo=actual.slice(0,start)+texto+actual.slice(end);

            if(setter)setter.call(el,nuevo);else el.value=nuevo;
            try{el.setSelectionRange(start+texto.length,start+texto.length)}catch(_e){}

            // React/Amazon Connect escucha el evento input para sincronizar el estado.
            el.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:"insertText",data:texto}));
            el.dispatchEvent(new Event("change",{bubbles:true}));
          }

          return {
            inserted:true,
            amazonConnect:!!connect,
            nodeId:el.getAttribute?.("data-node-id")||"",
            composer:!!el.closest?.('[data-testid="chat-composer"]')
          };
        }catch(e){
          return {inserted:false,reason:String(e)};
        }
      }
    });

    const hit=resultados?.find(r=>r.result?.inserted);
    if(hit){
      if(statusId){
        status(statusId,hit.result.amazonConnect?"Insertado en el composer de Amazon Connect.":"Insertado en el campo de texto activo.");
      }
      return;
    }

    await navigator.clipboard.writeText(texto);
    if(statusId)status(statusId,"No pude acceder al composer. Speech copiado.");
    alert("No pude insertar directamente en el campo de Amazon Connect. El speech quedó copiado en el portapapeles.");
  }catch(e){
    await navigator.clipboard.writeText(texto);
    if(statusId)status(statusId,"No pude insertar. Speech copiado.");
    alert("No pude insertar directamente en Amazon Connect. El speech quedó copiado en el portapapeles.");
  }
}

function htmlWord(text){return text.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll("\n","<br>")}
async function word(texto,nombre){if(!texto)return;const html=`<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><style>body{font-family:Arial,sans-serif;font-size:11pt;line-height:1.45}</style></head><body>${htmlWord(texto)}</body></html>`,blob=new Blob(["\ufeff",html],{type:"application/msword"}),url=URL.createObjectURL(blob),fecha=new Date().toISOString().slice(0,10);await chrome.downloads.download({url,filename:`${nombre}_${fecha}.doc`,saveAs:true});setTimeout(()=>URL.revokeObjectURL(url),5000)}
function safeName(x){return(x||"").replace(/[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑ_-]+/g,"_").replace(/^_+|_+$/g,"")}

// SEC-01: el estado de trabajo (datos del cliente) vive sólo en memoria
// (chrome.storage.session: se borra al cerrar el navegador) y vence a las 8 h.
// Los speeches generados no se guardan: se regeneran a partir de los datos.
const STATE_KEY="speechFinanceState";
const STATE_TTL_MS=8*60*60*1000;
const NO_PERSIST=new Set(["r_o_out","r_v_out","s_o_out","s_v_out"]);
function collect(){const values={};staticIds.forEach(id=>{if($(id)&&!NO_PERSIST.has(id))values[id]=$(id).value});return{values,refiLoans,reestruLoans,activeMode,activePhase,savedAt:Date.now()}}
function saveState(){chrome.storage.session.set({[STATE_KEY]:collect()})}
function saveDebounced(){clearTimeout(saveTimer);saveTimer=setTimeout(saveState,200)}
async function loadState(){let{[STATE_KEY]:s}=await chrome.storage.session.get(STATE_KEY);if(s&&!(Date.now()-(s.savedAt||0)<STATE_TTL_MS)){s=null;await chrome.storage.session.remove(STATE_KEY)}if(s){Object.entries(s.values||{}).forEach(([id,val])=>{if($(id))$(id).value=val??""});refiLoans=Array.isArray(s.refiLoans)?s.refiLoans:[];reestruLoans=Array.isArray(s.reestruLoans)?s.reestruLoans:[];activeMode=s.activeMode||"refi";activePhase=s.activePhase||"oferta"}renderLoans("refi");renderLoans("reestru");showPanel()}
async function clearMode(mode){if(!confirm(`¿Querés borrar todos los datos de ${mode==="refi"?"refinanciación":"reestructuración"} y comenzar una nueva operación?`))return;const prefix=mode==="refi"?"r_":"s_";staticIds.filter(id=>id.startsWith(prefix)).forEach(id=>{if($(id))$(id).value=""});if(mode==="refi"){refiLoans=[];renderLoans("refi")}else{reestruLoans=[];renderLoans("reestru")}activePhase="oferta";saveState();showPanel();document.dispatchEvent(new CustomEvent("speecher:operation-cleared",{detail:{mode}}))}
staticIds.forEach(id=>{if($(id)){ $(id).addEventListener("input",saveDebounced);$(id).addEventListener("change",saveDebounced)}});

$("r_import_emerix_offer").addEventListener("click",()=>importFromEmerix("r_o_status"));$("r_import_emerix_sale").addEventListener("click",()=>importFromEmerix("r_import_status"));$("r_o_gen").addEventListener("click",genRefiOffer);$("r_o_copy").addEventListener("click",()=>{if(!v("r_o_out"))genRefiOffer();copiar("r_o_out","r_o_copy","r_o_status")});$("r_o_insert").addEventListener("click",()=>{if(!v("r_o_out"))genRefiOffer();insertar($("r_o_out").value,"r_o_status")});$("r_o_word").addEventListener("click",()=>{if(!v("r_o_out"))genRefiOffer();word($("r_o_out").value,"ofrecimiento_refinanciacion")});
$("r_v_gen").addEventListener("click",genRefiSale);$("r_v_copy").addEventListener("click",()=>{if(!v("r_v_out"))genRefiSale();copiar("r_v_out","r_v_copy","r_v_status")});$("r_v_insert").addEventListener("click",()=>{if(!v("r_v_out"))genRefiSale();insertar($("r_v_out").value,"r_v_status")});$("r_v_word").addEventListener("click",()=>{if(!v("r_v_out"))genRefiSale();word($("r_v_out").value,`refinanciacion_${safeName(v("r_v_nombre"))||"cliente"}`)});$("r_clear").addEventListener("click",()=>clearMode("refi"));
$("s_import_emerix_offer").addEventListener("click",()=>importReestruFromEmerix("s_o_status"));$("s_import_emerix_sale").addEventListener("click",()=>importReestruFromEmerix("s_import_status"));$("s_o_gen").addEventListener("click",genReestruOffer);$("s_o_copy").addEventListener("click",()=>{if(!v("s_o_out"))genReestruOffer();copiar("s_o_out","s_o_copy","s_o_status")});$("s_o_insert").addEventListener("click",()=>{if(!v("s_o_out"))genReestruOffer();insertar($("s_o_out").value,"s_o_status")});$("s_o_word").addEventListener("click",()=>{if(!v("s_o_out"))genReestruOffer();word($("s_o_out").value,"ofrecimiento_reestructuracion")});
$("s_v_gen").addEventListener("click",genReestruSale);$("s_v_copy").addEventListener("click",()=>{if(!v("s_v_out"))genReestruSale();copiar("s_v_out","s_v_copy","s_v_status")});$("s_v_insert").addEventListener("click",()=>{if(!v("s_v_out"))genReestruSale();insertar($("s_v_out").value,"s_v_status")});$("s_v_word").addEventListener("click",()=>{if(!v("s_v_out"))genReestruSale();word($("s_v_out").value,`reestructuracion_${safeName(v("s_v_nombre"))||"cliente"}`)});$("s_clear").addEventListener("click",()=>clearMode("reestru"));
loadState();