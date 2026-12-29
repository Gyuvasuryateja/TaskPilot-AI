import { request } from './api'

export type TaskLanguageStrings = {
  eyebrow: string
  title: string
  subtitle: string
  newTask: string
  searchPlaceholder: string
  all: string
  pending: string
  completed: string
  allPriorities: string
  high: string
  medium: string
  low: string
  taskLanguage: string
  unscheduled: string
  deadline: string
  rescheduled: string
  tasksOf: string
  noTasks: string
  noTasksHint: string
  noMatch: string
  clearFilters: string
  triage: string
  apply: string
  suggested: string
  translating: string
  showOriginal: string
  showTranslated: string
  retry: string
  openSettings: string
}

export const TASK_UI_STRINGS: Record<string, TaskLanguageStrings> = {
  'en-IN': {
    eyebrow: 'WORK QUEUE',
    title: 'Tasks',
    subtitle: 'Your plans, steps and priorities.',
    newTask: 'New task',
    searchPlaceholder: 'Search tasks or steps…',
    all: 'All',
    pending: 'Pending',
    completed: 'Completed',
    allPriorities: 'All priorities',
    high: 'High',
    medium: 'Medium',
    low: 'Low',
    taskLanguage: 'Task language',
    unscheduled: 'Unscheduled',
    deadline: 'Deadline',
    rescheduled: 'Rescheduled',
    tasksOf: '{shown} of {total} tasks',
    noTasks: 'No tasks here yet',
    noTasksHint: 'Create a task or ask the agent to plan one.',
    noMatch: 'No matching tasks',
    clearFilters: 'Clear filters',
    triage: 'Prism triage',
    apply: 'Apply',
    suggested: 'Suggested',
    translating: 'Translating tasks into {lang}…',
    showOriginal: 'Show original',
    showTranslated: 'Show translated',
    retry: 'Retry',
    openSettings: 'Open Settings',
  },
  'hi-IN': {
    eyebrow: 'कार्य सूची',
    title: 'कार्य',
    subtitle: 'आपकी योजनाएँ, चरण और प्राथमिकताएँ।',
    newTask: 'नया कार्य',
    searchPlaceholder: 'कार्य या चरण खोजें…',
    all: 'सभी',
    pending: 'लंबित',
    completed: 'पूर्ण',
    allPriorities: 'सभी प्राथमिकताएँ',
    high: 'उच्च',
    medium: 'मध्यम',
    low: 'निम्न',
    taskLanguage: 'कार्य भाषा',
    unscheduled: 'अनिर्धारित',
    deadline: 'समय-सीमा',
    rescheduled: 'पुनर्निर्धारित',
    tasksOf: '{total} में से {shown} कार्य',
    noTasks: 'अभी कोई कार्य नहीं है',
    noTasksHint: 'नया कार्य बनाएँ या एजेंट से योजना बनाने को कहें।',
    noMatch: 'कोई मेल खाने वाला कार्य नहीं',
    clearFilters: 'फ़िल्टर हटाएँ',
    triage: 'प्राथमिकता जांचें',
    apply: 'लागू करें',
    suggested: 'सुझाव',
    translating: 'कार्यों का {lang} में अनुवाद हो रहा है…',
    showOriginal: 'मूल दिखाएँ',
    showTranslated: 'अनुवाद दिखाएँ',
    retry: 'पुनः प्रयास करें',
    openSettings: 'सेटिंग्स खोलें',
  },
  'te-IN': {
    eyebrow: 'పనుల జాబితా',
    title: 'పనులు',
    subtitle: 'మీ ప్రణాళికలు, దశలు మరియు ప్రాధాన్యతలు.',
    newTask: 'కొత్త పని',
    searchPlaceholder: 'పనులు లేదా దశలను వెతకండి…',
    all: 'అన్నీ',
    pending: 'పెండింగ్',
    completed: 'పూర్తయ్యాయి',
    allPriorities: 'అన్ని ప్రాధాన్యతలు',
    high: 'అధికం',
    medium: 'మధ్యమం',
    low: 'తక్కువ',
    taskLanguage: 'పనుల భాష',
    unscheduled: 'షెడ్యూల్ కాలేదు',
    deadline: 'గడువు',
    rescheduled: 'రీషెడ్యూల్',
    tasksOf: '{total} లో {shown} పనులు',
    noTasks: 'ఇక్కడ ఇంకా పనులు లేవు',
    noTasksHint: 'కొత్త పనిని సృష్టించండి లేదా ఏజెంట్‌ని అడగండి.',
    noMatch: 'సరిపోయే పనులు లేవు',
    clearFilters: 'ఫిల్టర్లను క్లియర్ చేయండి',
    triage: 'ప్రాధాన్యత సూచన',
    apply: 'వర్తింపజేయి',
    suggested: 'సూచించబడింది',
    translating: 'పనులను {lang} లోకి అనువదిస్తోంది…',
    showOriginal: 'మూలం చూపించు',
    showTranslated: 'అనువాదం చూపించు',
    retry: 'మళ్లీ ప్రయత్నించండి',
    openSettings: 'సెట్టింగ్‌లు తెరవండి',
  },
  'ta-IN': {
    eyebrow: 'பணி வரிசை',
    title: 'பணிகள்',
    subtitle: 'உங்கள் திட்டங்கள், படிகள் மற்றும் முன்னுரிமைகள்.',
    newTask: 'புதிய பணி',
    searchPlaceholder: 'பணிகள் அல்லது படிகளைத் தேடு…',
    all: 'அனைத்தும்',
    pending: 'நிலுவையில்',
    completed: 'முடிந்தவை',
    allPriorities: 'அனைத்து முன்னுரிமைகளும்',
    high: 'உயர்',
    medium: 'நடுத்தர',
    low: 'குறைந்த',
    taskLanguage: 'பணி மொழி',
    unscheduled: 'திட்டமிடப்படவில்லை',
    deadline: 'கெடு',
    rescheduled: 'மீண்டும் திட்டமிடப்பட்டது',
    tasksOf: '{total} இல் {shown} பணிகள்',
    noTasks: 'இங்கு இன்னும் பணிகள் இல்லை',
    noTasksHint: 'புதிய பணியை உருவாக்கவும் அல்லது ஏஜென்ட்டிடம் கேட்கவும்.',
    noMatch: 'பொருந்தும் பணிகள் இல்லை',
    clearFilters: 'வடிகட்டிகளை நீக்கு',
    triage: 'முன்னுரிமை ஆய்வு',
    apply: 'பயன்படுத்து',
    suggested: 'பரிந்துரை',
    translating: 'பணிகள் {lang} மொழியில் மொழிபெயர்க்கப்படுகின்றன…',
    showOriginal: 'மூலத்தைக் காட்டு',
    showTranslated: 'மொழிபெயர்ப்பைக் காட்டு',
    retry: 'மீண்டும் முயற்சி',
    openSettings: 'அமைப்புகள்',
  },
  'bn-IN': {
    eyebrow: 'কাজের তালিকা',
    title: 'কাজ',
    subtitle: 'আপনার পরিকল্পনা, ধাপ ও অগ্রাধিকার।',
    newTask: 'নতুন কাজ',
    searchPlaceholder: 'কাজ বা ধাপ খুঁজুন…',
    all: 'সব',
    pending: 'বাকি',
    completed: 'সম্পন্ন',
    allPriorities: 'সব অগ্রাধিকার',
    high: 'উচ্চ',
    medium: 'মাঝারি',
    low: 'নিম্ন',
    taskLanguage: 'কাজের ভাষা',
    unscheduled: 'নির্ধারিত নয়',
    deadline: 'শেষ তারিখ',
    rescheduled: 'পুনর্নির্ধারিত',
    tasksOf: '{total} এর মধ্যে {shown}টি কাজ',
    noTasks: 'এখনও কোনো কাজ নেই',
    noTasksHint: 'নতুন কাজ তৈরি করুন বা এজেন্টকে পরিকল্পনা করতে বলুন।',
    noMatch: 'কোনো মিলে যাওয়া কাজ নেই',
    clearFilters: 'ফিল্টার মুছুন',
    triage: 'অগ্রাধিকার পরীক্ষা',
    apply: 'প্রয়োগ করুন',
    suggested: 'প্রস্তাবিত',
    translating: 'কাজগুলো {lang} ভাষায় অনুবাদ হচ্ছে…',
    showOriginal: 'মূল দেখুন',
    showTranslated: 'অনুবাদ দেখুন',
    retry: 'আবার চেষ্টা করুন',
    openSettings: 'সেটিংস খুলুন',
  },
  'gu-IN': {
    eyebrow: 'કાર્ય સૂચિ',
    title: 'કાર્યો',
    subtitle: 'તમારી યોજનાઓ, પગલાં અને પ્રાથમિકતાઓ.',
    newTask: 'નવું કાર્ય',
    searchPlaceholder: 'કાર્ય અથવા પગલાં શોધો…',
    all: 'બધા',
    pending: 'બાકી',
    completed: 'પૂર્ણ',
    allPriorities: 'બધી પ્રાથમિકતાઓ',
    high: 'ઉચ્ચ',
    medium: 'મધ્યમ',
    low: 'ઓછી',
    taskLanguage: 'કાર્ય ભાષા',
    unscheduled: 'અનિર્ધારિત',
    deadline: 'અંતિમ તારીખ',
    rescheduled: 'પુનઃનિર્ધારિત',
    tasksOf: '{total} માંથી {shown} કાર્યો',
    noTasks: 'હજુ સુધી કોઈ કાર્ય નથી',
    noTasksHint: 'નવું કાર્ય બનાવો અથવા એજન્ટને પૂછો.',
    noMatch: 'મેળ ખાતા કોઈ કાર્યો નથી',
    clearFilters: 'ફિલ્ટર સાફ કરો',
    triage: 'પ્રાથમિકતા તપાસ',
    apply: 'લાગુ કરો',
    suggested: 'સૂચવેલ',
    translating: 'કાર્યોનો {lang} માં અનુવાદ થઈ રહ્યો છે…',
    showOriginal: 'મૂળ બતાવો',
    showTranslated: 'અનુવાદ બતાવો',
    retry: 'ફરી પ્રયાસ કરો',
    openSettings: 'સેટિંગ્સ ખોલો',
  },
  'kn-IN': {
    eyebrow: 'ಕಾರ್ಯಗಳ ಪಟ್ಟಿ',
    title: 'ಕಾರ್ಯಗಳು',
    subtitle: 'ನಿಮ್ಮ ಯೋಜನೆಗಳು, ಹಂತಗಳು ಮತ್ತು ಆದ್ಯತೆಗಳು.',
    newTask: 'ಹೊಸ ಕಾರ್ಯ',
    searchPlaceholder: 'ಕಾರ್ಯ ಅಥವಾ ಹಂತಗಳನ್ನು ಹುಡುಕಿ…',
    all: 'ಎಲ್ಲಾ',
    pending: 'ಬಾಕಿ',
    completed: 'ಪೂರ್ಣಗೊಂಡಿದೆ',
    allPriorities: 'ಎಲ್ಲಾ ಆದ್ಯತೆಗಳು',
    high: 'ಹೆಚ್ಚು',
    medium: 'ಮಧ್ಯಮ',
    low: 'ಕಡಿಮೆ',
    taskLanguage: 'ಕಾರ್ಯದ ಭಾಷೆ',
    unscheduled: 'ನಿಗದಿಯಾಗಿಲ್ಲ',
    deadline: 'ಗಡುವು',
    rescheduled: 'ಮರುನಿಗದಿ',
    tasksOf: '{total} ರಲ್ಲಿ {shown} ಕಾರ್ಯಗಳು',
    noTasks: 'ಇಲ್ಲಿ ಇನ್ನೂ ಕಾರ್ಯಗಳಿಲ್ಲ',
    noTasksHint: 'ಹೊಸ ಕಾರ್ಯ ರಚಿಸಿ ಅಥವಾ ಏಜೆಂಟ್‌ಗೆ ಕೇಳಿ.',
    noMatch: 'ಹೊಂದುವ ಕಾರ್ಯಗಳಿಲ್ಲ',
    clearFilters: 'ಫಿಲ್ಟರ್ ತೆರವುಗೊಳಿಸಿ',
    triage: 'ಆದ್ಯತೆ ಪರಿಶೀಲನೆ',
    apply: 'ಅನ್ವಯಿಸು',
    suggested: 'ಸೂಚನೆ',
    translating: 'ಕಾರ್ಯಗಳನ್ನು {lang} ಗೆ ಅನುವಾದಿಸಲಾಗುತ್ತಿದೆ…',
    showOriginal: 'ಮೂಲ ತೋರಿಸಿ',
    showTranslated: 'ಅನುವಾದ ತೋರಿಸಿ',
    retry: 'ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ',
    openSettings: 'ಸೆಟ್ಟಿಂಗ್‌ಗಳು',
  },
  'ml-IN': {
    eyebrow: 'ടാസ്ക് പട്ടിക',
    title: 'ടാസ്ക്കുകൾ',
    subtitle: 'നിങ്ങളുടെ പദ്ധതികളും ഘട്ടങ്ങളും മുൻഗണനകളും.',
    newTask: 'പുതിയ ടാസ്ക്',
    searchPlaceholder: 'ടാസ്ക്കുകളോ ഘട്ടങ്ങളോ തിരയുക…',
    all: 'എല്ലാം',
    pending: 'ബാക്കിയുള്ളവ',
    completed: 'പൂർത്തിയായവ',
    allPriorities: 'എല്ലാ മുൻഗണനകളും',
    high: 'ഉയർന്നത്',
    medium: 'ഇടത്തരം',
    low: 'കുറഞ്ഞത്',
    taskLanguage: 'ടാസ്ക് ഭാഷ',
    unscheduled: 'ഷെഡ്യൂൾ ചെയ്തിട്ടില്ല',
    deadline: 'അവസാന തീയതി',
    rescheduled: 'പുനഃക്രമീകരിച്ചത്',
    tasksOf: '{total}-ൽ {shown} ടാസ്ക്കുകൾ',
    noTasks: 'ഇവിടെ ഇതുവരെ ടാസ്ക്കുകളില്ല',
    noTasksHint: 'പുതിയ ടാസ്ക് സൃഷ്ടിക്കൂ അല്ലെങ്കിൽ ഏജന്റിനോട് ചോദിക്കൂ.',
    noMatch: 'പൊരുത്തപ്പെടുന്ന ടാസ്ക്കുകളില്ല',
    clearFilters: 'ഫിൽറ്ററുകൾ മായ്ക്കുക',
    triage: 'മുൻഗണന പരിശോധന',
    apply: 'പ്രയോഗിക്കുക',
    suggested: 'നിർദ്ദേശം',
    translating: 'ടാസ്ക്കുകൾ {lang}-ലേക്ക് വിവർത്തനം ചെയ്യുന്നു…',
    showOriginal: 'യഥാർത്ഥം കാണിക്കുക',
    showTranslated: 'വിവർത്തനം കാണിക്കുക',
    retry: 'വീണ്ടും ശ്രമിക്കുക',
    openSettings: 'ക്രമീകരണങ്ങൾ',
  },
  'mr-IN': {
    eyebrow: 'कार्य यादी',
    title: 'कार्ये',
    subtitle: 'तुमच्या योजना, टप्पे आणि प्राधान्ये.',
    newTask: 'नवीन कार्य',
    searchPlaceholder: 'कार्ये किंवा टप्पे शोधा…',
    all: 'सर्व',
    pending: 'प्रलंबित',
    completed: 'पूर्ण',
    allPriorities: 'सर्व प्राधान्ये',
    high: 'उच्च',
    medium: 'मध्यम',
    low: 'कमी',
    taskLanguage: 'कार्य भाषा',
    unscheduled: 'अनिर्धारित',
    deadline: 'अंतिम मुदत',
    rescheduled: 'पुन्हा नियोजित',
    tasksOf: '{total} पैकी {shown} कार्ये',
    noTasks: 'अजून कोणतीही कार्ये नाहीत',
    noTasksHint: 'नवीन कार्य तयार करा किंवा एजंटला विचारा.',
    noMatch: 'जुळणारी कार्ये नाहीत',
    clearFilters: 'फिल्टर काढा',
    triage: 'प्राधान्य तपासणी',
    apply: 'लागू करा',
    suggested: 'सूचना',
    translating: 'कार्यांचे {lang} मध्ये भाषांतर सुरू आहे…',
    showOriginal: 'मूळ दाखवा',
    showTranslated: 'भाषांतर दाखवा',
    retry: 'पुन्हा प्रयत्न करा',
    openSettings: 'सेटिंग्ज उघडा',
  },
  'od-IN': {
    eyebrow: 'କାର୍ଯ୍ୟ ତାଲିକା',
    title: 'କାର୍ଯ୍ୟଗୁଡ଼ିକ',
    subtitle: 'ଆପଣଙ୍କ ଯୋଜନା, ପଦକ୍ଷେପ ଏବଂ ପ୍ରାଥମିକତା।',
    newTask: 'ନୂଆ କାର୍ଯ୍ୟ',
    searchPlaceholder: 'କାର୍ଯ୍ୟ କିମ୍ବା ପଦକ୍ଷେପ ଖୋଜନ୍ତୁ…',
    all: 'ସବୁ',
    pending: 'ବାକି',
    completed: 'ସମ୍ପୂର୍ଣ୍ଣ',
    allPriorities: 'ସବୁ ପ୍ରାଥମିକତା',
    high: 'ଉଚ୍ଚ',
    medium: 'ମଧ୍ୟମ',
    low: 'କମ୍',
    taskLanguage: 'କାର୍ଯ୍ୟ ଭାଷା',
    unscheduled: 'ନିର୍ଦ୍ଧାରିତ ନୁହେଁ',
    deadline: 'ଶେଷ ତାରିଖ',
    rescheduled: 'ପୁନଃନିର୍ଦ୍ଧାରିତ',
    tasksOf: '{total} ରୁ {shown} କାର୍ଯ୍ୟ',
    noTasks: 'ଏଠାରେ ଏପର୍ଯ୍ୟନ୍ତ କୌଣସି କାର୍ଯ୍ୟ ନାହିଁ',
    noTasksHint: 'ଏକ ନୂଆ କାର୍ଯ୍ୟ ତିଆରି କରନ୍ତୁ କିମ୍ବା ଏଜେଣ୍ଟଙ୍କୁ ପଚାରନ୍ତୁ।',
    noMatch: 'କୌଣସି ମେଳ ଖାଉଥିବା କାର୍ଯ୍ୟ ନାହିଁ',
    clearFilters: 'ଫିଲ୍ଟର ହଟାନ୍ତୁ',
    triage: 'ପ୍ରାଥମିକତା ଯାଞ୍ଚ',
    apply: 'ପ୍ରୟୋଗ କରନ୍ତୁ',
    suggested: 'ପରାମର୍ଶ',
    translating: 'କାର୍ଯ୍ୟଗୁଡ଼ିକୁ {lang} ରେ ଅନୁବାଦ କରାଯାଉଛି…',
    showOriginal: 'ମୂଳ ଦେଖାନ୍ତୁ',
    showTranslated: 'ଅନୁବାଦ ଦେଖାନ୍ତୁ',
    retry: 'ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ',
    openSettings: 'ସେଟିଂସ୍ ଖୋଲନ୍ତୁ',
  },
  'pa-IN': {
    eyebrow: 'ਕੰਮਾਂ ਦੀ ਸੂਚੀ',
    title: 'ਕੰਮ',
    subtitle: 'ਤੁਹਾਡੀਆਂ ਯੋਜਨਾਵਾਂ, ਕਦਮ ਅਤੇ ਤਰਜੀਹਾਂ।',
    newTask: 'ਨਵਾਂ ਕੰਮ',
    searchPlaceholder: 'ਕੰਮ ਜਾਂ ਕਦਮ ਖੋਜੋ…',
    all: 'ਸਭ',
    pending: 'ਬਾਕੀ',
    completed: 'ਪੂਰੇ',
    allPriorities: 'ਸਾਰੀਆਂ ਤਰਜੀਹਾਂ',
    high: 'ਉੱਚ',
    medium: 'ਦਰਮਿਆਨੀ',
    low: 'ਘੱਟ',
    taskLanguage: 'ਕੰਮ ਭਾਸ਼ਾ',
    unscheduled: 'ਨਿਯਤ ਨਹੀਂ',
    deadline: 'ਅੰਤਿਮ ਮਿਤੀ',
    rescheduled: 'ਮੁੜ ਨਿਯਤ',
    tasksOf: '{total} ਵਿੱਚੋਂ {shown} ਕੰਮ',
    noTasks: 'ਇੱਥੇ ਹਾਲੇ ਕੋਈ ਕੰਮ ਨਹੀਂ',
    noTasksHint: 'ਨਵਾਂ ਕੰਮ ਬਣਾਓ ਜਾਂ ਏਜੰਟ ਨੂੰ ਪੁੱਛੋ।',
    noMatch: 'ਕੋਈ ਮਿਲਦਾ ਕੰਮ ਨਹੀਂ',
    clearFilters: 'ਫਿਲਟਰ ਹਟਾਓ',
    triage: 'ਤਰਜੀਹ ਜਾਂਚ',
    apply: 'ਲਾਗੂ ਕਰੋ',
    suggested: 'ਸੁਝਾਅ',
    translating: 'ਕੰਮਾਂ ਦਾ {lang} ਵਿੱਚ ਅਨੁਵਾਦ ਹੋ ਰਿਹਾ ਹੈ…',
    showOriginal: 'ਮੂਲ ਦਿਖਾਓ',
    showTranslated: 'ਅਨੁਵਾਦ ਦਿਖਾਓ',
    retry: 'ਦੁਬਾਰਾ ਕੋਸ਼ਿਸ਼ ਕਰੋ',
    openSettings: 'ਸੈਟਿੰਗਾਂ ਖੋਲ੍ਹੋ',
  },
}

export function getTaskStrings(lang: string): TaskLanguageStrings {
  return TASK_UI_STRINGS[lang] || TASK_UI_STRINGS['en-IN']
}

const INDIC_SCRIPT_RE = /[\u0900-\u0D7F]/

export function needsTaskTranslation(text: string, targetLang: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  if (targetLang === 'en-IN') return INDIC_SCRIPT_RE.test(trimmed)
  return true
}

const CACHE_KEY = 'taskpilot_task_translations_v1'
const memoryCache = new Map<string, string>()
let cacheLoaded = false

function loadCache() {
  if (cacheLoaded) return
  cacheLoaded = true
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw) as Record<string, string>
    if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string' && v.trim()) memoryCache.set(k, v)
      }
    }
  } catch { /* Optional browser cache. */ }
}

function saveCache() {
  try {
    const entries = Array.from(memoryCache.entries()).slice(-500)
    localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(entries)))
  } catch { /* Ignore quota errors. */ }
}

export function getCachedTaskTranslation(text: string, targetLang: string): string | null {
  loadCache()
  const key = `${targetLang}::${text.trim()}`
  return memoryCache.get(key) || null
}

function setCachedTaskTranslation(text: string, targetLang: string, translated: string) {
  loadCache()
  const key = `${targetLang}::${text.trim()}`
  memoryCache.set(key, translated)
}

async function translateSingle(text: string, targetLang: string): Promise<string> {
  const payload = text.replace(/\s+/g, ' ').trim().slice(0, 950)
  const result = await request<{ text?: string; translated_text?: string }>(
    '/translate',
    { text: payload, source: 'auto', target: targetLang, model: 'sarvam-translate:v1' },
    'POST',
    45000,
  )
  const out = String(result?.text || result?.translated_text || '').trim()
  if (!out) throw new Error('Translation service returned an empty response.')
  return out
}

export async function translateTaskStrings(
  texts: string[],
  targetLang: string,
): Promise<{ map: Record<string, string>; error?: string }> {
  loadCache()
  const unique = Array.from(
    new Set(
      texts
        .map(t => t.replace(/\s+/g, ' ').trim())
        .filter(t => needsTaskTranslation(t, targetLang)),
    ),
  )
  const out: Record<string, string> = {}
  const missing: string[] = []
  for (const item of unique) {
    const cached = getCachedTaskTranslation(item, targetLang)
    if (cached) out[item] = cached
    else missing.push(item)
  }
  if (missing.length === 0) return { map: out }

  // Pack lines <= 900 chars per /translate request (backend max_length is 1000).
  const chunks: string[][] = []
  let current: string[] = []
  let currentLen = 0
  for (const item of missing) {
    const safe = item.slice(0, 880)
    const addedLen = safe.length + (current.length ? 1 : 0)
    if (current.length > 0 && currentLen + addedLen > 900) {
      chunks.push(current)
      current = [safe]
      currentLen = safe.length
    } else {
      current.push(safe)
      currentLen += addedLen
    }
  }
  if (current.length > 0) chunks.push(current)

  let firstError: string | undefined
  for (const chunk of chunks) {
    try {
      if (chunk.length === 1) {
        const translated = await translateSingle(chunk[0], targetLang)
        out[chunk[0]] = translated
        setCachedTaskTranslation(chunk[0], targetLang, translated)
      } else {
        const joined = chunk.join('\n')
        const res = await request<{ text?: string; translated_text?: string }>(
          '/translate',
          { text: joined, source: 'auto', target: targetLang, model: 'sarvam-translate:v1' },
          'POST',
          45000,
        )
        const lines = String(res?.text || res?.translated_text || '')
          .split('\n')
          .map(line => line.trim())
          .filter(Boolean)
        if (lines.length === chunk.length) {
          chunk.forEach((orig, idx) => {
            out[orig] = lines[idx]
            setCachedTaskTranslation(orig, targetLang, lines[idx])
          })
        } else {
          for (const orig of chunk) {
            const single = await translateSingle(orig, targetLang)
            out[orig] = single
            setCachedTaskTranslation(orig, targetLang, single)
          }
        }
      }
    } catch (err) {
      firstError = firstError || (err instanceof Error ? err.message : 'Translation failed.')
      break
    }
  }
  saveCache()
  return { map: out, error: firstError }
}
