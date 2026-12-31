package main

import "testing"

func TestAdSuzgeci(t *testing.T) {
	uygun := []string{
		"taha", "Ayşe", "x", "31", "🎧", "Tahâ Gemici", "J. R. R. Tolkien", "M.K. Atatürk", "S.K.", "A. M.", "K. Aşar", "B. Ok", "Ana L.", "T.C. Emre",
		"Amina Koç", "Amina Koyuncu", "Amine", "AMIN", "Nazım", "Nazlı", "Naz1", "naz162", "Naz!", "anan1967", "Canan", "Malik", "Kemal", "k3mal", "mal1k", "Cemal34", "Maal", "Annan",
		"Habib Nedim", "Yunus Alakuş", "YunusAlakuş", "seraptalay", "P. Usta", "S. Kerim", "Kawa T.", "OğuzKerpiç", "KERPİÇ", "ÜMİT PIÇAK", "torosburcu", "TaşAkpınar", "Şinasi Kerimoğlu", "hulusikerim", "meryem_ince57", "bünyaminakkoyunlu", "Mehmet İncel", "Eşoğlu", "Cuma", "Okçu", "Ishaq", "Harshit",
		"klasik", "klasiktir", "eksik", "aşık", "müzik", "sık", "sıkı dostlar", "SIKICI", "SIKILMIŞ", "SIKIŞIK", "sikke", "oynayarak", "yaramaz", "yarasa", "sıçan", "sıçra", "Sicario",
		"seksen", "Essex", "kaşarlı tost", "analiz", "kanal", "sucuk", "çok", "öç", "götür", "götürü", "got7", "köpekbalığı", "31cihan", "okuduğum",
		"Boku no Hero", "book", "MacBook", "mall", "epic", "Picasso", "assassin", "Jack Assassin", "class", "Dickens", "Hancock", "peacock", "cocktail", "Hellboy", "Scunthorpe",
		"Nigeria", "I am Groot", "Shiitake", "rapper", "Wankel", "torpedo", "Uranus", "document", "ambition", "Comart", "Ayşe Ana'nın torunu", "Bonner", "Dingil", "Skyrim", "Alan Cumming", "Taşağıl", "Bahar Sızan", "gotik", "Goethe", "Sikh", "seeks",
		"FB1907", "1907", "455", "a55", "sani1664", "ferid1073", "*Taha*", "~taha~", "$taha$", "Шамиль", "李小龙",
	}
	uygunsuz := []string{
		"siktir", "SİKTİR", "SIKTIR", "sıktır", "s1kt1r", "s!kt!r", "$iktir", "s*ktir", "s#ktir", "siiiiktir", "s.i.k.t.i.r", "S İ K T İ R", "s iktir", "sik tir git", "hassiktir", "sktr", "sikerim", "SikTir", "OroSpu", "GeRiZeKaLı", "AliCanSalak",
		"sik", "s1k", "sik31", "31sik", "taha31sik", "xXsikXx", "sikik", "sikişken", "ananısikeyim", "amk", "AMK", "a.m.k", "4mk", "tahaamk", "aq", "am", "Am 31", "amına koyayım", "aminakoyim", "amcık",
		"orospu", "0r0spu", "or0spu", "orosbu", "oruspu", "oros pu", "Taha Orospu", "tahaorospu", "orospuçocuğu", "o.ç.", "oç", "piç", "pic", "p1ç", "göt", "götte", "sikten", "ananın", "yarramın", "hassittir", "götveren", "gotveren", "taha göt", "yarrak", "yarram", "taşşak",
		"ibne", "ipne", "İBNE", "IBNE", "puşt", "pezevenk", "gavat", "kahpe", "kaltak", "KalTak", "kal tak", "şerefsiz", "serefsiz", "ŞEREFSİZ", "aptal", "4pt4l", "süperaptal", "salak", "s4l@k", "salaaaak", "SaLaK", "TahaSalak",
		"mal", "mal31", "gerizekalı", "geri zekâlı", "gerzek", "dangalak", "yavşak", "bok", "boook", "sıçtım", "31ci", "taha 31 çekiyor", "sapık", "pedofil", "porno", "p0rn0", "hitler", "pkk",
		"fuck", "FUCK YOU", "f.u.c.k", "f u c k", "fuuuuck", "fck", "f*ck", "phuck", "motherfucker", "nigger", "n1gg3r", "n1gg4", "bitch", "b!tch", "biatch", "asshole", "a$$", "a55hole", "dickhead", "pussy", "pu$$y",
		"cunt", "whore", "slut", "faggot", "retard", "idiot", "id10t", "stupid", "loser", "kys", "kill yourself", "nazi", "b00bs", "Taha is gay bitch",
		"ѕіk", "ѕік", "ｓｉｋ", "𝓼𝓲𝓴", "ⓢⓘⓚ", "🅢🅘🅚", "🆂🅸🅺", "🇸🇮🇰", "ꜱɪᴋ", "šik", "s̶i̶k̶", "🖕",
	}
	for _, ad := range uygun {
		if soz := uygunsuzSoz(sadeMetin(ad, enUzunAd)); soz != "" {
			t.Errorf("%q geçmeliydi, %q yüzünden geçmedi", ad, soz)
		}
	}
	for _, ad := range uygunsuz {
		if uygunsuzSoz(sadeMetin(ad, enUzunAd)) == "" {
			t.Errorf("%q geçmemeliydi", ad)
		}
	}
}
