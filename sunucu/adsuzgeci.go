package main

import (
	"regexp"
	"strings"
	"sync"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"
)

// Ad süzgeci: kapıyı çalanın ve adını değiştirenin yazdığı adda Türkçe ya da İngilizce küfür, hakaret ve cinsel söz
// olmasın. Liste her şeyi bilemez; kalanına kapıda içeridekiler karar verir. Bir halkın, bir yönelimin adı hakaret
// sayılmaz; yalnızca aşağılamak için kullanılanlar listededir.
//
// Listede bir söz:
//
//	harf         kendisi, uzatılmışı ("salaaak"), yerine yazılan rakam ya da işaret ("s4l@k"), gizlenmişi ("sal*k")
//	ç ğ ı ö ş ü  sadesi de ("serefsiz"). Tersi olmaz: "sık", "sik" değildir
//	Ç Ğ I Ö Ş Ü  sadesi olmaz: "göt" evet, "got" hayır. İ: büyük yazılmış ı olabilecek I sayılmaz ("SIKICI")
//	=            önceki harfin ikizi olmaz: "bok", "boook" evet, "book" hayır
//	~            başta/sonda: sözcüğün öncesi/devamı ne olursa olsun; yoksa sözcüğün tamamı
//	^            adın tamamı: "Am" evet, "I am Groot" hayır
//	boşluk       olabilir de, olmayabilir de
//	( | ) ?      düzenli ifadedeki gibi

// Araya boşluk konmuşları da aranır: "s iktir".
const kufurler = `
	~or(o|u)(s|z)p(u|ı)~, or(o|u)(s|z)b(u|ı)~, or(s|z)(p|b)u~, ors(p|b)~, orosto(pol|ban)~,
	sik, sİkİ, sikko, sik(kafa|kırı|gibi|beyin)~, siki(m|n)(i|e|de|den|in|le|iz|ize|sonik|trak|dirik)?, sik=e, siken(ler|in)?, siker(sin|iz|ken|se)?, siker(im|ler|t)~, sik=es(en|i)~,
	~sikey(i)?m~, ~sikeydi~, ~sik(i|e)c(em|eğim|eğiz|ez|en)~, sikem, sİkİcİ(ler)?, sikik~, sİkİl(miş|en|e|İr|di|sİn)~, sİkİl, sikip, sİkİş~, sİkİy(im|or)~,
	sikler~, sikli, siklem(e|iyor)~, sikme~, sikmiş~, siks(in|em|ey|iz|ok)~, sik(t|d)(i|ı|r)~, sikte(n)?, ~siktiğim~,
	~s(ı)?ktır (git|gid|ol|lan|et)~, has(ı)?kt(ı)?r~, hs(ı)?kt(ı)?r~, (has)?sittir~, sktir~, sktr~,
	sık(tır|erım|eyım), zik(eyim|erim|tir|tim|ecem|icem|iş|ik|im)~, sigtir~,
	^am, amI, amIn~, amcı(k|ğ)~, amcu(k|ğ)~, amck~, amcI, amk~, ~amk, amq~, a q, am(kafa|yala|pazar|feryad)~, am biti, amuğa~, amınoğlu~, ~amnako(y|d)~, amnsk~, amına go(y|d)~,
	~amına k=o(yım|yayım|yam|yar(ı)(m|z)|yacağ|yduğum|ydum|duğum|dum|rum|ym)~,
	anan(ı|ızı)?s(i)?k~, bacın(ı|a|ızı)?, eben(i|in|inki), avradını~, sülaleni~, ecdadını~, ceddini~, ırz(ın|sız)~,
	gÖt(ü|ün|ünü|ünüzü|üne|ünüze|ünde|ünden|ünün|üyle|üm|ümü|üme|ümde|ümün|e|te|ten|sün|süz|lük|çü|oş)?, ~gÖt, gÖtl(er|ü)~, göt(elek|lek|kafa|oğlan|lale|deliğ|yala)~, ~götver(en|ir|in)~, got(u|unu|une|umu|unden), gtver~,
	o Ç, oÇ(lar|un|sun), o çocuğu~, pıç(ler|lik|sin|siniz|kurusu|oğlu)?, pİÇ~,
	yarak~, ~yarrak~, ~yarrağ~, yarağ(ı|a)~, yarra, yarra(m|n)~, yrr(a)?k~, yarrk~, ~dalyarak~, (t|d)aŞak~, (t|d)assak~, dasak~, (t|d)aŞağ(ı|a|ım|ın|ımı|ını|ıma|ına), (t|d)aŞŞağ~, daltaşak~, çÜk(ü|üm|süz|lü)?, dÖl(ü|üm|ler|lü|süz)?,
	ıb(ı)?ne~, ~ıbne, ıpne~, puşt(lar|luk|sun)?, puŞt~, ~puŞt, ~pezeve(n|k|g)~, pezo, gava(t|d)(lar|lık|sın)?, kah(p|b)e~, godoş~, deyyus~, dürzü~, dümbük~, veled i zina~,
	~ko(y)?duğum~, (k|g)odumun(un)?, (k|g)o(ya)?yım, sok(ay|ar)ım, sokim, soktuğum~, sokuk~,
	sıÇ, sıÇ(t|a(r|yım|cağ)|ık|ıp|m|s)~, sıç(arım|arsın|tı|tım|tığım|ayım|mak|mık), atmık, osur(uk|du|ur|gan|ma|t)~`

// Baş harfle soyadının birleşimi olabilecek küfürler de buradadır ("S. Kerim"): bunların aralıklısı aranmaz.
const hakaretler = `
	sk(e)?r(i)?m, sk(e|i)?(y|c)(i|e)?m, skt(i)?(m|ğ)~, anan(ı|ın|ızı|ızın), anasını, kavat(lar|lık)?,
	aptal~, ~aptal, sal=ak~, ~sal=ak, ahmak(ça|lar|lık|sın|sınız)?, embesil~, ~dangalak~, andaval~, avanak~, budala~, dallama~, denyo~, ebleh~, enayi~,
	~geri zeka~, ~gerzek~, beyinsiz~, hödük~, mankafa~, lavuk~, zibidi~, akılsız~, keriz(ler|sin)?, hırbo~, defol~,
	ma=l=(lar|sın|sınız|mısın|oğlan|herif|kafa)?, mal oğlu~, ezik(ler|sin|siniz|lik)?, Ök=üz(ler|sün|lük)?, hıyar(lar|sın|ağası)?, eşşek~, eşek (oğlu|herif|kafa|sıpa)~, eşşoğlu~, it oğlu~, hayvan (oğlu|herif)~,
	bo=k(tan|lu|sun|lar|luk|um|unu|çu|lama)?, bok(kafa|böce)~, bombok,
	~şerefs(i|ı)?z~, haysiyetsiz~, namussuz~, ahlaksız~, karaktersiz~, onursuz~, soysuz~, cibil(l)?iyet(siz|ini)~, allahsız~, kafasız~,
	terbiyesiz~, edepsiz~, utanmaz~, hayasız~, küstah~, yüzsüz~, görgüsüz~, ikiyüzlü~, müptezel~, sahtekar~, kalleş(ler|lik|sin)?, dalkavuk~, yobaz~, zonta(lar)?, maganda~, Çomar(lar|lık)?, liboş~, şırfıntı~,
	~yavşak~, yavşa(r|ma|yan)~, yalaka~, kepaze~, rezil(ler|sin|siniz|lik)?, aşağılık~, pislik~, iğrenç~, ŞiŞko~, özürlü~, spasti(k|c)~,
	kIro(lar|sun)?, kro(lar|sun)?, zenci(ler|sin|siniz)?, kancık~, kaltak~, sürtük~, şıllık~, kevaşe~, kaŞar(lar|sın|ım)?, aşifte~, fahişe~, fuhuş~, kerhane~, ker=ane, genelev~, nonoş~, oğlancı(lar|lık)?,
	sapık~, azgın~, abazan~, sübyanc~, ~pedofil~, tecavüz~, ensest~, se=ks(çi|ci)?, sekskolik~, ~porno~, eroti(k|c)~, orgazm~, mast(ü|u)rb~, vajina~, kl(i)?toris~, sperm~, osbir~, bÜzÜk, bızır,
	sakso, saksoc(u|ı)~, domal, domal(t|dı|ıyo|mak|sın|ın|ay)~, otuz bir (ci|çek)~, ~31 çı(ler|yım|sın)?, ~31 çek(en|er|iyor|me|mek)?, anüs,
	geber, geber(in|sin|ik|ip|t|me|mi)~, kendini (öldür|as), intihar et, hitler~, pkk~, fetÖ, fetöc~, ışid(çi|ci|li)?, terörist~`

const ingilizce = `
	~fuck~, fuk(er|ers|in|ing|you|off)?, fck~, fcuk~, phuck~, ~nigg(er|a)~, negro(s)?, ~faggot~, fag(s)?, tranny~, spic(s)?, chink(s)?, gook(s)?, beaner(s)?,
	shit(s|ty|head|heads|hole|face|bag|ter|show|er)?, ~bullshit~, (dip|holy|horse|bat|ape)shit~, ~bitch~, biatch~, ~whore~, slut(s|ty)?, skank(s|y)?, thot(s)?, hoe(s)?, hooker(s)?,
	cunt(s)?, twat(s)?, wank(er|ers|ing|s)?, prick(s)?, ~bastard~, douche bag~, scumbag~, tosser(s)?, bollocks, mofo(s)?, cuck(s|old|olds)?, madafaka~, bugger(s)?, bell end~, knob head~,
	ass(es=|hat|wipe)?, ~asshole~, ~arsehole~, arse, ass (lick|fuck|clown|kiss|munch|face)~, ~dumbass~, ~jackass~, (dumb|jack|fat) ass,
	dick(s|face)?, ~dick (head|suck)~, cock(s)?, ~cock suck~, pussy(s|boy)?, pussies, pen=is(es|im|in|i|ler|li)?, vagina~, clit(s)?, clitoris~, vulva~, nipple(s)?, bon=er(s)?, schlong~, an=al, anus, scrotum~, (nut|ball) sack~,
	boob(s|ies|ie)?, tits, titt(y|ies), butt (hole|plug|fuck|sex)~, cum(s)?, cum(shot|slut)~, jizz~, dildo(s|lar|cu)?, (blow|hand|rim|foot) job~,
	sex(s|o|ci|çi)?, porn(s|hub|star)?, hentai~, milf(s)?, horny, nude(s)?, orgy, orgasm~, deep throat~, cunniling~, fellatio~, gang bang~, creampie~, bukkake~, ejaculat~, threesome, strap on, fisting, shemale~, nympho~, es(k|c)ort~, prostitut~, incest~, rap=e(s|d)?, rap=ist~, molester~, bestialit~, sodom(y|ize)~, jail bait~, pedo(s|bear)?, ~p(a)?edoph~, pervert~,
	~idi(y)?ot~, ~stupid~, moron(s)?, imbecil~, loser(s)?, dumb, ~retarded~, retard(s)?, jerk(s|off)?, suck(s|er|ers)?, suck (my|it|me)~, crap(py)?, piss(ed|er|ing|off)?, turd(s)?, fart(s|er|ing)?,
	kys, kill your self~, stfu, gtfo, nazi(s|ler)?, neo nazi~, sieg heil~, swastika~, wetback~, raghead~`

// harfSinifi: listedeki harfin adda nasıl yazılabileceği; burada olmayanlar yalnızca kendileridir.
var harfSinifi = map[rune]string{
	'a': "a4@", 'b': "b8", 'e': "e3€", 'g': "g69", 'i': "iI1!|", 'k': "kq", 'l': "l1|", 'o': "o0", 's': "s5$", 't': "t7", 'u': "uv", 'v': "vw", 'z': "z2",
	'ç': "çc", 'ğ': "ğg69", 'ı': "ıiI1!|", 'ö': "öo0", 'ş': "şs5$", 'ü': "üuv",
	'Ç': "ç", 'Ğ': "ğ", 'I': "ı", 'İ': "i1!|", 'Ö': "ö0", 'Ş': "ş", 'Ü': "ü",
}

const (
	rakamlar = "0123456789!|"
	// Sözcüğün başı ve sonu. Rakamlar da ("sik31"), "xX" süsü de sözcüğü bitirir; iki harfin arasındaki tek rakam harf
	// yerinedir ("k3mal").
	sozcukBasi = `(?:^| |xx|(?:^|\PL)[@$€` + rakamlar + `])`
	sozcukSonu = `(?:$| |xx|[@$€` + rakamlar + `](?:$|\PL))`
)

type yasakSoz struct {
	bitisik  *regexp.Regexp
	aralikli *regexp.Regexp // "s iktir", "kal tak"
	agir     bool           // aralıklısı adın içinde de aranır; ötekilerinki yalnızca adın tamamıysa
	tamAd    bool
}

var yasakSozler = sync.OnceValue(func() (liste []yasakSoz) {
	for i, sozler := range []string{kufurler, hakaretler, ingilizce} {
		for _, soz := range strings.Split(sozler, ",") {
			soz, tamAd := strings.CutPrefix(strings.TrimSpace(soz), "^")
			soz, basiAcik := strings.CutPrefix(soz, "~")
			soz, sonuAcik := strings.CutSuffix(soz, "~")
			bas, son := sozcukBasi, sozcukSonu
			if basiAcik {
				bas = ""
			}
			if sonuAcik {
				son = ""
			}
			liste = append(liste, yasakSoz{
				regexp.MustCompile(bas + "(" + sozKalibi(soz, "") + ")" + son),
				regexp.MustCompile(sozcukBasi + "(" + sozKalibi(soz, " ?") + ")" + sozcukSonu),
				i == 0 || basiAcik && sonuAcik, tamAd,
			})
		}
	}
	return
})

// sozKalibi: listedeki sözün düzenli ifadesi. ara: harflerin arasında olabilecek.
func sozKalibi(soz, ara string) string {
	var b strings.Builder
	harfler, ilk := []rune(soz), true
	for i, r := range harfler {
		switch r {
		case '(':
			b.WriteString("(?:")
		case '|', ')', '?':
			b.WriteRune(r)
		case ' ':
			b.WriteString(" ?")
		case '=':
		default:
			sinif := harfSinifi[r]
			if sinif == "" {
				sinif = string(r)
			}
			uzatma := strings.TrimRight(sinif, "@$€"+rakamlar)
			if !ilk {
				b.WriteString(ara)
				sinif += "*"
			}
			b.WriteString("[" + sinif + "]")
			switch {
			case uzatma == "": // "31"
			case i+1 < len(harfler) && harfler[i+1] == '=':
				b.WriteString("(?:[" + uzatma + "]{2,})?")
			default:
				b.WriteString("[" + uzatma + "]*")
			}
			ilk = false
		}
	}
	return b.String()
}

var tekHarf = regexp.MustCompile(`(?:^| )[^ ](?: |$)`)

// uygunsuzSoz: adın içindeki uygunsuz söz; yoksa "".
func uygunsuzSoz(ad string) string {
	metin := adIskeleti(ad)
	hepsi := harfSay(metin)
	for _, y := range yasakSozler() {
		for _, m := range y.bitisik.FindAllStringSubmatchIndex(metin, -1) {
			soz := metin[m[2]:m[3]]
			if harfYerine(soz, metin[m[3]:]) && (!y.tamAd || harfSay(soz) == hepsi) {
				return soz
			}
		}
		if y.tamAd { // "A. M." baş harfler olabilir
			continue
		}
		for _, m := range y.aralikli.FindAllStringSubmatchIndex(metin, -1) {
			soz := metin[m[2]:m[3]]
			n := harfSay(soz)
			// "K. Aşar", "Ana L." da baş harflidir.
			if harfYerine(soz, metin[m[3]:]) && (n == hepsi && (y.agir || !tekHarf.MatchString(soz)) || n >= 5 && y.agir) {
				return soz
			}
		}
	}
	return ""
}

// harfYerine: sözdeki rakamlar gerçekten harf yerine mi? "s1k", "n1gg4" evet; "455", "naz1", "ince57" hayır.
func harfYerine(soz, devami string) bool {
	harf, rakam := 0, 0
	for _, r := range soz {
		if strings.ContainsRune(rakamlar, r) {
			rakam++
		} else if r != ' ' && r != '*' {
			harf++
		}
	}
	if harf < 2 || harf < rakam {
		return false
	}
	sondaki := len(soz) - len(strings.TrimRight(soz, rakamlar))
	sonraki, _ := utf8.DecodeRuneInString(devami)
	return sondaki == 0 || unicode.IsLetter(sonraki) || sondaki == 1 && harf+rakam > 4 && !unicode.IsDigit(sonraki)
}

func harfSay(metin string) (n int) {
	for _, r := range metin {
		if unicode.IsLetter(r) {
			n++
		}
	}
	return
}

// benzerHarf: başka alfabelerin ve süslü yazıların aynı görünen harfleri. Kalanı (𝓼, ｓ, ⓢ, š) ayrıştırılınca düz harfe
// iner.
var benzerHarf = func() map[rune]string {
	m := map[rune]string{'ß': "ss", 'æ': "ae", 'œ': "oe", '🖕': " fuck ", '卐': " nazi ", '卍': " nazi "}
	for _, e := range [][2]string{
		{"ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘʀꜱᴛᴜᴠᴡʏᴢ", "abcdefghijklmnoprstuvwyz"},
		{"авеіікмнорсстухѕјԁһԛԝүґ", "abeiikmhopcctyxsjdhqwyr"},
		{"αβεηικνορτυχωγ", "abenikvoptuxwy"},
		{"øđħłŧðəɐɑɓƈɗɛɠɡɦɨɩʝƙɱɲŋɵɔƥɾʂƭʈʇʊʋʍƴƶʐșț", "odhltdeaabcdegghiijkmnnoopsstttuvwyzzşt"},
	} {
		duz := []rune(e[1])
		for i, r := range []rune(e[0]) {
			m[r] = string(duz[i])
		}
	}
	for i := range rune(26) { // 🅂 zaten ayrışır; 🅢 🆂 🇸 ayrışmaz
		for _, bas := range []rune{0x1f150, 0x1f170, 0x1f1e6} {
			m[bas+i] = " " + string('a'+i) + " "
		}
	}
	return m
}()

var (
	bitisikSozcuk = regexp.MustCompile(`(\pL\pL\p{Ll})(\p{Lu}\pL)`) // "TahaSalak"; "SaLaK" tek sözcüktür
	bostakiYildiz = regexp.MustCompile(`(^|\PL)\*+|\*+($|\PL)`)     // "*Taha*"; harflerin arasındaki gizlemedir: "s*k"
	tekTek        = regexp.MustCompile(`(?:^| )[^ ](?: [^ ]){2,}(?: |$)`)
)

// adIskeleti: adın aranan hali: küçük harfler, rakamlar ve harf yerine yazılabilen işaretler; gerisi boşluktur. Tek tek
// yazılmış harfler birleşir: "s.i.k" → "sik". Büyük I kalır: "SIKICI" ı ile de okunabilir.
func adIskeleti(ad string) string {
	var b strings.Builder
	var yaz func(r rune, ayristir bool)
	yaz = func(r rune, ayristir bool) {
		if r == 'İ' {
			r = 'i'
		} else if r != 'I' {
			r = unicode.ToLower(r)
		}
		duz, benzer := benzerHarf[r]
		switch {
		case strings.ContainsRune("abcdefghijklmnopqrstuvwxyzçğıöşüI@$€*"+rakamlar, r):
			b.WriteRune(r)
		case r == '#' || r == '%': // "s#k"
			b.WriteByte('*')
		case benzer:
			b.WriteString(duz)
		case unicode.In(r, unicode.Mn, unicode.Me):
		case ayristir:
			for _, x := range norm.NFKD.String(string(r)) {
				yaz(x, false)
			}
		case unicode.IsLetter(r): // bilinmeyen harf de sözcüğün içindedir
			b.WriteRune(r)
		default:
			b.WriteByte(' ')
		}
	}
	for range 2 { // ikincisi, ilkinde harfleri paylaşılanları ayırır: "AliCanVeli"
		ad = bitisikSozcuk.ReplaceAllString(ad, "$1 $2")
	}
	for _, r := range ad {
		yaz(r, true)
	}
	metin := strings.Join(strings.Fields(bostakiYildiz.ReplaceAllString(b.String(), "$1 $2")), " ")
	return strings.TrimSpace(tekTek.ReplaceAllStringFunc(metin, func(s string) string {
		return " " + strings.ReplaceAll(s, " ", "") + " "
	}))
}
