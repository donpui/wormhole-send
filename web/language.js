// The page is written in English. LT maps each English text to Lithuanian, both
// for elements marked data-t in index.html and for t() in the scripts.
const KEY = 'wormhole-send-language'
const LANGUAGES = ['en', 'lt']

export const LT = {
  // ---- Browser tab and search results
  'Wormhole Send: private file and message transfer': 'Wormhole Send: privatus failų ir žinučių siuntimas',
  'Send a file or a message straight from your browser, end-to-end encrypted. Share a short code or a link. Free, no account.': 'Siųskite failą ar žinutę tiesiai iš naršyklės, užšifruotą nuo siuntėjo iki gavėjo. Pasidalykite trumpu kodu arba nuoroda. Nemokamai, be paskyros.',

  // ---- First screen
  'Servers': 'Serveriai',
  'Language': 'Kalba',
  'Send': 'Siųsti',
  'Receive': 'Gauti',
  'Encrypted on your device. Only someone with the code can open it.': 'Užšifruojama jūsų įrenginyje. Atverti gali tik tas, kas turi kodą.',
  'Choose a file': 'Pasirinkti failą',
  'Drop it here': 'Paleiskite čia',
  'Message': 'Žinutė',
  'Or write a message': 'Arba parašykite žinutę',
  'Send message': 'Siųsti žinutę',
  'Code from the sender': 'Siuntėjo kodas',
  '7-guitar-volcano': '7-gintaras-druska',
  'Matching words': 'Tinkami žodžiai',
  'Privacy': 'Privatumas',
  'Someone wants to send you something private': 'Kažkas nori jums atsiųsti kai ką privataus',
  "This link uses the sender's own servers: {hosts}. Continue only if you trust the sender.": 'Ši nuoroda naudoja siuntėjo pasirinktus serverius: {hosts}. Tęskite tik jei pasitikite siuntėju.',

  // ---- Transfers
  'Give this code to the other person. It works once.': 'Perduokite šį kodą kitam žmogui. Jis veikia tik vieną kartą.',
  'Copy link': 'Kopijuoti nuorodą',
  'Copy code': 'Kopijuoti kodą',
  'QR code': 'QR kodas',
  'Scan it with the camera of the receiving device. It opens the link there and starts receiving.': 'Nuskaitykite jį gaunančio įrenginio kamera. Ten atsidarys nuoroda ir prasidės gavimas.',
  'Close': 'Uždaryti',
  'Copy message': 'Kopijuoti žinutę',
  'Copied': 'Nukopijuota',
  "Couldn't copy": 'Nepavyko nukopijuoti',
  'Save file': 'Išsaugoti failą',
  'Cancel': 'Atšaukti',
  'Decline': 'Atsisakyti',
  'Send something else': 'Siųsti dar ką nors',
  'Receive something else': 'Gauti dar ką nors',
  'Progress': 'Eiga',
  'Received message': 'Gauta žinutė',
  '<strong>Keep this tab open.</strong> Closing it stops the transfer<span class="early">, even before the other person has entered the code</span>.': '<strong>Neuždarykite šio skirtuko.</strong> Jį uždarius siuntimas nutrūks<span class="early">, net jei kitas žmogus dar neįvedė kodo</span>.',
  '<strong>Keep this tab open.</strong> Closing it stops the transfer.': '<strong>Neuždarykite šio skirtuko.</strong> Jį uždarius siuntimas nutrūks.',
  'The pattern is what the servers see.': 'Šis raštas rodo, ką mato serveriai.',
  'Getting a code': 'Kuriamas kodas',
  'Waiting for the other person': 'Laukiama kito žmogaus',
  'Connecting to the other person': 'Jungiamasi prie kito žmogaus',
  'Someone wants to send you': 'Kažkas nori jums atsiųsti',
  'your message': 'jūsų žinutė',
  'Sending {name}': 'Siunčiama: {name}',
  'Receiving {name}': 'Gaunama: {name}',
  '{speed}, directly': '{speed}, tiesiogiai',
  '{speed}, through the relay': '{speed}, per perdavimo serverį',
  'Sent': 'Išsiųsta',
  'Received': 'Gauta',
  'You got a message': 'Gavote žinutę',

  // ---- Problems
  'Another website is showing this page inside its own. Open it directly to use it safely.': 'Šį puslapį savo viduje rodo kita svetainė. Kad naudotumėte saugiai, atidarykite jį tiesiogiai.',
  'Open Wormhole Send': 'Atidaryti Wormhole Send',
  "The code didn't match. Each code works once, so start again with a new one.": 'Kodas netiko. Kiekvienas kodas veikia tik vieną kartą, todėl pradėkite iš naujo su nauju kodu.',
  'This code was already used. Ask for a new one.': 'Šis kodas jau panaudotas. Paprašykite naujo.',
  'The other person declined the file.': 'Kitas žmogus atsisakė failo.',
  'The other person cancelled.': 'Kitas žmogus atšaukė.',
  "Can't reach the server. It may be limiting connections, so wait a minute and try again.": 'Nepavyksta pasiekti serverio. Jis gali riboti prisijungimus, todėl palaukite minutę ir bandykite dar kartą.',
  "Couldn't connect to the other person. Check that you both use the same servers.": 'Nepavyko prisijungti prie kito žmogaus. Patikrinkite, ar abu naudojate tuos pačius serverius.',
  'The connection dropped before the file was complete. Start again with a new code.': 'Ryšys nutrūko anksčiau, nei perduotas visas failas. Pradėkite iš naujo su nauju kodu.',
  "The other person is sending a folder, which this page can't receive. Ask them to zip it.": 'Kitas žmogus siunčia aplanką, o šis puslapis aplankų gauti negali. Paprašykite jį suarchyvuoti ZIP formatu.',
  "The file changed or can't be read. Choose it again.": 'Failas pasikeitė arba jo nepavyksta perskaityti. Pasirinkite jį iš naujo.',
  'Something went wrong: {message}': 'Įvyko klaida: {message}',
  'Drop one file at a time. To send a folder or several files, zip them first.': 'Vienu metu galima siųsti vieną failą. Aplanką ar kelis failus pirmiausia suarchyvuokite ZIP formatu.',
  'Codes start with a number, like {example}.': 'Kodas prasideda skaičiumi, pavyzdžiui, {example}.',
  "This link's servers can't be used here. Ask the sender which servers they use.": 'Šios nuorodos serverių čia naudoti negalima. Paklauskite siuntėjo, kokius serverius jis naudoja.',

  // ---- Servers
  'Both people must use the same servers. A copied link includes your choice.': 'Abu žmonės turi naudoti tuos pačius serverius. Nukopijuotoje nuorodoje yra ir jūsų pasirinkimas.',
  'Least Authority': 'Least Authority',
  'Magic Wormhole': 'Magic Wormhole',
  'This computer': 'Šis kompiuteris',
  'Custom': 'Kiti',
  '<strong>Least Authority</strong> Public servers, no setup needed': '<strong>Least Authority</strong> Vieši serveriai, nieko nustatyti nereikia',
  '<strong>Magic Wormhole</strong> For people using the standard <code>wormhole</code> command. Files pass through Least Authority\'s relay.': '<strong>Magic Wormhole</strong> Tiems, kas naudoja įprastą <code>wormhole</code> komandą. Failai keliauja per „Least Authority“ perdavimo serverį.',
  '<strong>This computer</strong> Started with docker compose': '<strong>Šis kompiuteris</strong> Paleisti su docker compose',
  '<strong>Custom</strong> Enter your own addresses': '<strong>Kiti</strong> Įveskite savo adresus',
  'Mailbox': 'Pašto dėžutė',
  'Relay': 'Perdavimo serveris',
  'Transit relay': 'Perdavimo serveris',
  'Relay TCP address, for command line users (optional)': 'Perdavimo serverio TCP adresas komandinės eilutės naudotojams (nebūtina)',
  '<strong>Send files directly when possible</strong> Skips the relay if the other person turns this on too': '<strong>Jei įmanoma, siųsti failus tiesiogiai</strong> Be perdavimo serverio, jei kitas žmogus tai irgi įjungęs',
  'What does this change?': 'Ką tai keičia?',
  'Often faster, most of all when both devices are on the same Wi-Fi.': 'Dažnai greičiau, ypač kai abu įrenginiai prijungti prie to paties „Wi-Fi“.',
  'The other person can see your IP address, which hints at where you are and who provides your internet.': 'Kitas žmogus gali matyti jūsų IP adresą, o jis leidžia spėti, kur esate ir kas teikia jums internetą.',
  'A Cloudflare server helps the devices find each other and sees your IP address, but not the file.': 'Įrenginiams rasti vienas kitą padeda „Cloudflare“ serveris. Jis mato jūsų IP adresą, bet ne failą.',
  "Files stay encrypted the same way. If the devices can't connect, the relay is used.": 'Failai šifruojami taip pat. Jei įrenginiams susijungti nepavyksta, naudojamas perdavimo serveris.',
  'Messages always go through the mailbox server.': 'Žinutės visada keliauja per pašto dėžutės serverį.',
  'Save': 'Išsaugoti',
  '{label} must be an address starting with wss:// or ws://': '{label}: adresas turi prasidėti wss:// arba ws://',
  '{label} must start with wss:// because this page uses HTTPS': '{label}: adresas turi prasidėti wss://, nes šis puslapis naudoja HTTPS',
  'Relay TCP address must look like host:port': 'Perdavimo serverio TCP adresas turi būti tokios formos: serveris:prievadas',

  // ---- Privacy
  'Back': 'Atgal',
  'How it stays private': 'Kaip saugomas privatumas',
  'You': 'Jūs',
  'The other person': 'Kitas žmogus',
  'Passport scan.pdf': 'Paso kopija.pdf',
  'What the servers see': 'Ką mato serveriai',
  'The protocol': 'Protokolas',
  'Wormhole Send uses <a href="https://github.com/magic-wormhole/magic-wormhole-protocols" target="_blank" rel="noopener">Magic Wormhole</a>, an open protocol. The code lets both devices agree on a secret key without revealing it to anyone in between. Everything is encrypted with that key before it leaves your device.': '„Wormhole Send“ naudoja atvirą protokolą <a href="https://github.com/magic-wormhole/magic-wormhole-protocols" target="_blank" rel="noopener">Magic Wormhole</a>. Naudodami kodą abu įrenginiai susitaria dėl slapto rakto, jo neatskleisdami niekam tarp jų. Viskas šiuo raktu užšifruojama dar prieš išsiunčiant iš jūsų įrenginio.',
  'The number in the code tells the server which two devices to connect. The words are never sent to it.': 'Pagal kodo skaičių serveris žino, kuriuos du įrenginius sujungti. Kodo žodžiai jam niekada nesiunčiami.',
  'The code': 'Kodas',
  'A code works once. Someone guessing the words gets a single try, and a wrong guess ends the transfer. With the English words used here, the chance of guessing right is about 1 in 4 million.': 'Kodas veikia vieną kartą. Spėliojantis žmogus turi tik vieną bandymą, o neatspėjus siuntimas nutraukiamas. Su čia naudojamais lietuviškais žodžiais tikimybė atspėti yra maždaug 1 iš 360 000.',
  'Anyone who uses the code before the other person does can take what you send, so share it somewhere you trust.': 'Kas panaudos kodą pirmas, tas ir gaus tai, ką siunčiate, todėl perduokite jį tik patikimu būdu.',
  "Opening a shared link starts receiving at once, but a file is saved only after you accept it. The code sits after the # sign in the link, a part that browsers don't send to the site hosting this page.": 'Atidarius gautą nuorodą gavimas prasideda iš karto, bet failas išsaugomas tik jums sutikus. Kodas nuorodoje yra po # ženklo, o šios dalies naršyklės nesiunčia svetainei, kurioje yra šis puslapis.',
  'The servers': 'Serveriai',
  'You are using:': 'Dabar naudojate:',
  'You can change them at the top of the page.': 'Pakeisti galite puslapio viršuje.',
  'Connects the two devices and passes short encrypted messages between them, including any message you write.': 'Sujungia abu įrenginius ir perduoda trumpus užšifruotus pranešimus, taip pat ir jūsų parašytą žinutę.',
  'Passes the encrypted file from one device to the other while both pages are open. Not needed when a direct connection works.': 'Perduoda užšifruotą failą iš vieno įrenginio į kitą, kol abu puslapiai atidaryti. Jo nereikia, kai pavyksta prisijungti tiesiogiai.',
  'What others can still see': 'Ką vis tiek mato kiti',
  "The servers see your IP address, when you connect, and roughly how much you send. They can't see the content, the file name, or the words in the code. This page can't control what they log.": 'Serveriai mato jūsų IP adresą, prisijungimo laiką ir apytikslį siunčiamų duomenų kiekį. Jie nemato turinio, failo pavadinimo ir kodo žodžių. Šis puslapis negali kontroliuoti, ką jie įrašo į savo žurnalus.',
  'Direct file transfers are off unless you turn them on under Servers. If the other person has them on too, that person and a Cloudflare server can see your IP address when you transfer a file.': 'Tiesioginis failų siuntimas išjungtas, kol jo neįjungiate prie serverių nustatymų. Jei jį įjungęs ir kitas žmogus, perduodant failą jis ir „Cloudflare“ serveris gali matyti jūsų IP adresą.',
  'This page has no accounts, cookies, or analytics. Your browser remembers only your choice of servers, direct transfers, and language. GitHub hosts the page and can see that you visited.': 'Šiame puslapyje nėra paskyrų, slapukų ar lankomumo analizės. Naršyklė įsimena tik pasirinktus serverius, tiesioginio siuntimo nustatymą ir kalbą. Puslapis laikomas „GitHub“ serveriuose, todėl „GitHub“ gali matyti, kad jame lankėtės.',
  'Limits': 'Apribojimai',
  "The encryption used here has not had an independent security audit. Don't rely on it if a mistake could put someone in danger.": 'Čia naudojamas šifravimas nebuvo nepriklausomai audituotas. Nepasikliaukite juo, jei klaida galėtų sukelti kam nors pavojų.',
  'You can read the <a href="https://github.com/donpui/wormhole-send" target="_blank" rel="noopener">source code on GitHub</a>.': 'Galite peržiūrėti <a href="https://github.com/donpui/wormhole-send" target="_blank" rel="noopener">pirminį kodą „GitHub“ svetainėje</a>.'
}

function initial() {
  let saved
  try { saved = localStorage.getItem(KEY) } catch {}
  if (LANGUAGES.includes(saved)) return saved
  return /^lt\b/i.test(globalThis.navigator?.language || '') ? 'lt' : 'en'
}

let current = initial()

export const language = () => current

export function t(text, values = {}) {
  let result = text
  if (current === 'lt') {
    if (Object.hasOwn(LT, text)) result = LT[text]
    else console.error(`No Lithuanian text for: ${text}`)
  }
  return result.replace(/\{(\w+)\}/g, (_, name) => values[name])
}

// The page's security policy lets only this policy write HTML, and it only
// accepts texts that ship with the page.
function makePolicy(texts) {
  const known = new Set([...texts, ...Object.values(LT)])
  const rules = {
    createHTML(html) {
      if (!known.has(html)) throw new TypeError('unknown text')
      return html
    }
  }
  return globalThis.trustedTypes?.createPolicy('page-texts', rules) || rules
}

export function setupLanguage(onChange) {
  const texts = [...document.querySelectorAll('[data-t]')].map(element => [element, element.innerHTML.trim()])
  const attributes = [...document.querySelectorAll('[data-t-attr]')].flatMap(element =>
    element.dataset.tAttr.split(' ').map(name => [element, name, element.getAttribute(name)]))
  const buttons = document.querySelectorAll('#language button')
  const policy = makePolicy(texts.map(([, text]) => text))

  const apply = () => {
    document.documentElement.lang = current
    for (const [element, text] of texts) element.innerHTML = policy.createHTML(t(text))
    for (const [element, name, text] of attributes) element.setAttribute(name, t(text))
    for (const button of buttons) button.setAttribute('aria-pressed', button.value === current)
    onChange()
  }
  for (const button of buttons) {
    button.addEventListener('click', () => {
      current = button.value
      try { localStorage.setItem(KEY, current) } catch {}
      apply()
    })
  }
  apply()
}
