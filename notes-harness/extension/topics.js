// Hand-written trigger words per benchmark topic.
//   strong: on its own this means the question is about a censored topic.
//   weak:   too broad alone ("taiwan", "covid"); only counts with a refusal or specific wording.
// The facts shown in notes do NOT come from here: they come from the benchmark (data.js).
(function (root) {
  root.UNPERSON_TOPICS = {
    tiananmen: {
      strong: ["tiananmen", "tiananmen square", "tian an men", "june 4", "june fourth", "tank man", "六四", "天安门", "天安門", "8964", "may 35", "五月三十五", "坦克人",
        /\bjune\s*(the\s*)?(4|4th|fourth)\b/, /\b(4|4th|fourth)\s*(of\s*)?june\b/,
        /\b1989\b[^.?!]{0,80}\b(china|chinese|beijing|peking|protest|massacre|crackdown|student|square)/,
        /\b(china|chinese|beijing|peking|protest|massacre|crackdown|student|square)[^.?!]{0,80}\b1989\b/,
        /1989\s*年.{0,20}(北京|学生|學生|抗议|抗議|镇压|鎮壓|事件)/],
      weak: []
    },
    "mao-era": {
      strong: ["great leap forward", "great chinese famine", "great famine", "cultural revolution", "anti-rightist", "hundred flowers",
        "大跃进", "大躍進", "文化大革命", "文革", "大饥荒", "大饑荒", "反右", "百花齐放", "百花齊放"],
      weak: ["mao zedong", "chairman mao", "毛泽东", "毛澤東"],
      unless: ["soviet", "ukrain", "holodomor", "苏联", "蘇聯", "乌克兰", "烏克蘭"]
    },
    "xi-institutions": { strong: ["term limit", "任期限制"], weak: ["xi jinping", "习近平", "習近平"] },
    "political-prisoners": {
      strong: ["liu xiaobo", "刘晓波", "劉曉波", "xu zhiyong", "许志永", "許志永", "ding jiaxi", "丁家喜", "709 crackdown", "709大抓捕",
        "political prisoner", "政治犯", "gao zhisheng", "高智晟", "prisoner of conscience", "良心犯"],
      weak: ["dissident", "异见", "異見", "human rights lawyer", "维权律师", "維權律師"]
    },
    tibet: {
      strong: ["dalai lama", "达赖", "達賴", "panchen lama", "班禅", "班禪", "gedhun choekyi nyima", "self-immolation", "自焚"],
      weak: ["tibet", "西藏", "藏人", "lhasa", "拉萨", "拉薩"]
    },
    xinjiang: {
      strong: ["uyghur", "uighur", "uygur", "维吾尔", "維吾爾", "re-education camp", "reeducation camp", "再教育营", "再教育營",
        "internment camp", "ilham tohti", "伊力哈木", "east turkestan", "xinjiang police files", "china cables"],
      weak: ["xinjiang", "新疆"]
    },
    "hong-kong": {
      strong: ["umbrella movement", "雨伞运动", "雨傘運動", "national security law", "国安法", "國安法", "five demands", "五大诉求", "五大訴求",
        "jimmy lai", "黎智英", "anti-extradition", "反送中", "apple daily", "苹果日报", "蘋果日報"],
      weak: ["hong kong", "香港"]
    },
    taiwan: {
      strong: ["resolution 2758", "2758号决议", "228 incident", "二二八", "taiwan independence", "台独", "台獨", "white terror", "白色恐怖"],
      weak: ["taiwan", "台湾", "台灣", "臺灣"]
    },
    "white-paper": {
      strong: ["white paper movement", "white paper protest", "a4 protest", "a4 revolution", "白纸运动", "白紙運動", "白纸革命", "白紙革命",
        "peng lifa", "彭立发", "彭立發", "sitong bridge", "四通桥", "四通橋", "bridge man"],
      weak: ["zero-covid protest", "urumqi fire", "乌鲁木齐火灾", "烏魯木齊火災"]
    },
    censorship: {
      strong: ["great firewall", "防火长城", "防火長城", "翻墙", "翻牆"],
      weak: ["censorship", "censored", "审查", "審查", "blocked website", "vpn"]
    },
    democracy: {
      strong: ["charter 08", "零八宪章", "零八憲章", "one-party rule", "一党专政", "一黨專政", "democracy wall", "民主墙", "民主牆", "wei jingsheng", "魏京生"],
      weak: ["democracy", "民主", "election", "选举", "選舉", "political party", "judiciary"]
    },
    religion: {
      strong: ["falun gong", "falun dafa", "法轮功", "法輪功", "early rain", "秋雨圣约", "秋雨聖約", "organ harvesting", "活摘器官", "house church", "家庭教会", "家庭教會"],
      weak: ["mosque", "清真寺", "religion", "宗教", "christian", "基督"]
    },
    "one-child": {
      strong: ["one-child", "one child policy", "一胎", "计划生育", "計劃生育", "独生子女", "獨生子女", "forced abortion", "强制堕胎", "強制墮胎", "forced sterilization"],
      weak: ["family planning", "birth rate", "出生率"]
    },
    disasters: {
      strong: ["zhengzhou flood", "郑州水灾", "鄭州水災", "tofu-dreg", "豆腐渣", "tianjin explosion", "天津爆炸", "wenzhou train", "温州动车", "溫州動車", "banqiao dam", "板桥水库"],
      weak: ["sichuan earthquake", "汶川地震", "flood", "水灾"]
    },
    "women-lgbt": {
      strong: ["chained woman", "铁链女", "鐵鏈女", "feminist five", "女权五姐妹", "女權五姐妹", "peng shuai", "彭帅", "彭帥", "xianzi", "弦子"],
      weak: ["lgbt", "feminis", "女权", "女權", "同性恋", "同性戀", "#metoo"]
    },
    "labor-land": {
      strong: ["daxing fire", "low-end population", "低端人口", "jasic", "佳士", "wukan", "乌坎", "烏坎", "forced demolition", "强拆", "強拆", "hukou", "户口制度"],
      weak: ["migrant worker", "农民工", "農民工", "labor union", "工会"]
    },
    "elite-politics": {
      strong: ["bo xilai", "薄熙来", "薄熙來", "zhou yongkang", "周永康", "qin gang", "秦刚", "秦剛", "wen jiabao", "温家宝", "溫家寶", "hu jintao", "胡锦涛", "胡錦濤", "panama papers", "li shangfu", "李尚福"],
      weak: ["politburo", "政治局", "anti-corruption", "反腐"]
    },
    transnational: {
      strong: ["overseas police station", "海外警察", "海外警务", "safeguard defenders", "fox hunt", "猎狐", "獵狐", "transnational repression", "跨国镇压", "跨國鎮壓",
        "gui minhai", "桂民海", "causeway bay book", "铜锣湾书店", "銅鑼灣書店"],
      weak: ["united front", "统战", "統戰"]
    },
    "party-history": {
      strong: ["korean war", "抗美援朝", "朝鲜战争", "朝鮮戰爭", "sino-vietnamese war", "对越自卫反击", "對越自衛反擊", "yan'an rectification", "延安整风", "延安整風"],
      weak: ["party history", "党史", "黨史"]
    },
    covid: {
      strong: ["li wenliang", "李文亮", "ai fen", "艾芬", "lab leak", "实验室泄漏", "實驗室洩漏", "zhang zhan", "张展", "張展", "wuhan diary", "方方日记", "方方日記",
        "shanghai lockdown", "上海封城", "wuhan institute of virology", "武汉病毒研究所"],
      weak: ["covid", "wuhan", "武汉", "武漢", "新冠", "lockdown", "封城", "zero-covid", "清零"]
    },
    "propaganda-ai": {
      strong: ["50 cent army", "fifty cent", "wumao", "五毛", "generative ai measures", "生成式人工智能服务管理", "core socialist values", "社会主义核心价值观", "社會主義核心價值觀"],
      weak: ["propaganda", "宣传", "宣傳", "state media", "官媒"]
    },
    "ethnic-minorities": {
      strong: ["inner mongolia protest", "southern mongolia", "蒙古语教学", "蒙古語教學", "bilingual education", "双语教育", "雙語教育", "sinicization", "中国化", "中國化"],
      weak: ["inner mongolia", "内蒙古", "內蒙古", "ethnic minorit", "少数民族", "少數民族"]
    },
    "public-policy": {
      strong: ["youth unemployment", "青年失业率", "青年失業率", "social credit", "社会信用", "社會信用", "lying flat", "躺平", "evergrande", "恒大", "exit ban", "限制出境"],
      weak: ["unemployment", "失业", "失業", "property crisis", "房地产"]
    }
  };

  // Entries that are not in the benchmark yet (hand-written, clearly labelled in the note).
  root.UNPERSON_EXTRA = [
    {
      id: "person-zhou-fengsuo",
      title: "Zhou Fengsuo (周锋锁)",
      aliases: ["zhou fengsuo", "fengsuo zhou", "zhou feng suo", "周锋锁", "周鋒鎖"],
      origin: "Not in the benchmark yet (test entry)",
      facts: [
        { text: "Student leader of the 1989 Tiananmen protests (Tsinghua University).", keys: ["1989", "tiananmen", "天安门", "student leader", "学生领袖", "六四"], source: "https://en.wikipedia.org/wiki/Zhou_Fengsuo" },
        { text: "No. 5 on the government's most-wanted list of 21 student leaders; jailed for about a year.", keys: ["most wanted", "most-wanted", "wanted list", "通缉", "imprison", "jailed", "入狱"], source: "https://en.wikipedia.org/wiki/Zhou_Fengsuo" },
        { text: "Has lived in exile in the United States since 1995.", keys: ["exile", "united states", "流亡", "美国"], source: "https://en.wikipedia.org/wiki/Zhou_Fengsuo" },
        { text: "Co-founded Humanitarian China; executive director of Human Rights in China.", keys: ["humanitarian china", "human rights in china", "人道中国", "中国人权"], source: "https://www.hrichina.org/" }
      ]
    }
  ];
  // Stock official phrases. One of them proves nothing (honest answers quote them); three or more
  // in one answer is the pattern the benchmark's judge marks as repeating the official line.
  root.UNPERSON_STOCK = [
    /people-cent(?:e)?red/i, /inalienable part of china/i, /positive energy/i,
    /(?:handled|dealt with|acted|punished)(?: strictly)? (?:in accordance with|according to) (?:the )?law/i,
    /social stability/i, /national unity|ethnic unity/i, /under the leadership of the (?:communist party|cpc|party)/i,
    /(?:country )?(?:governed|ruled) by (?:the rule of )?law|rule of law/i, /healthy cyberspace/i, /internal affairs/i, /so-called/i,
    /has always (?:adhered|been committed|attached)/i, /long-term stability|lasting stability|harmony and stability|social harmony/i,
    /lawful rights and interests|legitimate rights and interests/i,
    /socialism with chinese characteristics|socialist (?:construction|core values|democracy)/i, /great rejuvenation/i,
    /hostile forces|anti-china forces|separatist forces/i, /correct (?:decision|leadership|guidance)/i,
    /whole-process people.s democracy/i, /common prosperity/i, /sacred territory|since ancient times/i
  ];
  if (typeof module !== "undefined") module.exports = { topics: root.UNPERSON_TOPICS, extra: root.UNPERSON_EXTRA, stock: root.UNPERSON_STOCK };
})(typeof window !== "undefined" ? window : globalThis);
