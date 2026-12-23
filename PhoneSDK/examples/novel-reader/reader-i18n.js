// UI-only translations. Never apply these to user book text or chapter names.
let glassesLanguage;

export function language(nav = globalThis.navigator) {
  if (glassesLanguage) return glassesLanguage;
  const tag = nav?.languages?.[0] || nav?.language || 'en';
  return /^zh(?:[-_]|$)/i.test(tag) ? 'zh-CN' : 'en';
}

// Wait briefly for the initial UI language. Older companions never reply.
// Keep accepting updates for this connection even after a slow first reply.
export function createLocaleSync(send, refresh, timers = globalThis) {
  let watch;
  function apply(value) {
    glassesLanguage = value;
    refresh();
  }
  function accept({ token, language: value }) {
    if (!watch || token !== watch.token) return;
    watch.finish();
    apply(value);
  }
  function request(token) {
    if (watch?.waiting) return watch.ready;
    const entry = { token, waiting: true };
    watch = entry;
    entry.ready = new Promise(resolve => {
      // The phone may start slightly ahead of the glasses plugin.
      const attempt = () => Promise.resolve().then(() => {
        if (entry.waiting) return send(token);
      }).catch(() => { /* A busy link can recover on the retry. */ });
      const retry = timers.setTimeout(attempt, 600);
      const timeout = timers.setTimeout(() => accept({ token }), 1500);
      entry.finish = () => {
        entry.waiting = false;
        timers.clearTimeout(retry);
        timers.clearTimeout(timeout);
        resolve();
      };
      attempt();
    });
    return entry.ready;
  }
  function reset() {
    watch?.finish();
    watch = undefined;
    apply(undefined);
  }
  return { request, accept, reset, matches: token => watch?.token === token };
}

export const messages = {
  'Reading ended': '阅读已结束',
  'Retrying narration ({0}/{1})…': '正在重试朗读（{0}/{1}）…',
  'Narration unavailable. Continuing with automatic page turns.': '朗读暂不可用，已切换为自动翻页。',
  'Library': '我的书架', 'Auto-read': '自动朗读', 'Display on glasses': '眼镜显示',
  'Back to reader': '返回阅读页',
  'Enable “Display on glasses” first.': '请先开启眼镜显示，再关闭自动朗读。',
  'Enable “Auto-read” first.': '请先开启自动朗读，再关闭眼镜显示。',
  'Switch to Page Turn before hiding the glasses display.': '滚动模式需要眼镜显示，请先切换到翻页模式。',
  'Engine': '朗读引擎', 'Voice': '朗读角色', 'Font size': '眼镜字号', 'Mode': '阅读模式',
  'Could not synchronize narration highlight: {0}': '朗读高亮同步失败：{0}',
  'Enable narration?': '是否开启朗读？',
  'Start reading this book aloud? Online voices require an internet connection and send the text to the speech provider.': '是否开始朗读当前书籍？在线语音需要网络连接，并会将正文发送给语音服务商。',
  'Not now': '暂不开启',
  'Enable narration': '开启朗读',
  'User Guide': '使用说明',
  'Could not open the user guide: {0}': '无法打开使用说明：{0}',
  'Tap Read from Current Position once to enable online audio.': '首次播放在线语音，请点击一次“从当前位置朗读”开启音频。',
  'Audio interrupted. Tap Continue Narration to restore sound.': '音频已中断，请点击“继续朗读”恢复声音。',
  'Audio is blocked. Tap Continue to enable playback.': '音频播放被系统拦截，请点击“继续朗读”开启播放。',
  'Bridge ready. You can now import a TXT, EPUB or PDF file.': '连接已就绪，可以导入 TXT、EPUB 或 PDF 文件。',
  'PDFs must be 128 MB or smaller, contain extractable text and have no password protection.': 'PDF 最大支持 128 MB，仅支持可提取文字且无密码保护的文件。',
  'Import': '导入', 'Supported formats: TXT, EPUB and PDF': '支持 TXT、EPUB、PDF 格式',
  'Import information': '导入说明',
  'Library ready. Import a TXT, EPUB or PDF file to start reading.': '书库已就绪，请导入 TXT、EPUB 或 PDF 文件开始阅读。',
  'PDF imported successfully. {0} pages; {1} pages without text skipped.': 'PDF 导入成功，共 {0} 页，跳过 {1} 个无文字页面。',
  'The glasses received PDF text for local layout.': '眼镜已收到 PDF 文字，正在本地排版。',
  'PDF must be no larger than 128 MiB': 'PDF 文件不能超过 128 MB。',
  'The selected file is not a valid PDF': '所选文件不是有效的 PDF。',
  'Password-protected PDF files are not supported': '暂不支持需要密码的 PDF，请先解除密码保护。',
  'PDF exceeds the 10000-page limit': 'PDF 超过 10000 页的支持上限。',
  'PDF page text exceeds the supported limit': 'PDF 单页文字超过支持上限。',
  'PDF extracted text exceeds 16 MiB': 'PDF 提取文字超过 16 MiB。',
  'PDF has no extractable text. Scanned PDFs require OCR and are not supported': 'PDF 没有可提取的文字。暂不支持需要 OCR 识别的扫描版 PDF。',
  'PDF page index is unavailable; reimport the book': 'PDF 页面索引不可用，请重新导入。',
  'PDF text changed after indexing; reimport the book': 'PDF 文字与索引不一致，请重新导入。',
  'Invalid PDF reading cursor': 'PDF 阅读位置无效。',
  'Invalid PDF page index': 'PDF 页面索引无效。',
  'PDF window is too small for the next character': 'PDF 文字窗口不足以容纳下一个字符。',
  'Invalid PDF file stream': 'PDF 文件读取凭据无效。',
  'Invalid PDF binary stream': 'PDF 文件数据流无效。',
  'PDF download is incomplete': 'PDF 文件读取不完整。',
  'Narration voice': '朗读角色',
  'Narration speed': '朗读速度',
  'Show illustrations during narration': '朗读时显示插图',
  'Reading': '阅读设置',
  'Narration speed:': '朗读速度：',
  'Show novel on glasses': '眼镜显示',
  'Hide the novel without stopping speech. Turn display on again to show the current reading position.': '关闭时隐藏小说，不停止朗读；重新开启显示当前阅读位置。',
  'Could not synchronize glasses display: {0}': '无法同步眼镜显示状态：{0}',
  'Automatic narration': '自动朗读',
  'When enabled, opening a book starts narration in Page Turn mode. Pausing stays paused; disabling stops speech.': '开启后，打开书籍会在翻页模式下自动朗读。暂停后保持暂停；关闭开关停止朗读。',
  'Could not synchronize narration controls: {0}': '无法同步朗读控制状态：{0}',
  'Preparing speech…': '正在准备语音…',
  'Synthesizing speech…': '正在合成语音…',
  'Loading speech audio…': '正在加载音频…',
  'Buffering speech…': '正在缓冲语音…',
  'Female': '女声', 'Male': '男声',
  'Speech engine': '朗读引擎',
  'System TTS': '系统 TTS',
  'Edge TTS (online)': 'Edge TTS（在线）',
  'Changing engines stops narration. Edge sends the current and next passage to Microsoft; it requires network access and a compatible App. On failure, select System TTS and restart.': '切换引擎会停止朗读。Edge 会将当前及下一段文字发送给微软，需要网络授权和兼容的 App。连接失败时可切回系统 TTS 重新开始。',
  'In Page Turn mode, each page is spoken continuously before turning. Following text is preloaded without moving the display. Continue resumes at the last reported word, or restarts this page if the voice provides no position. Online voices may send text to their provider.': '翻页模式下，整页连续朗读完才翻页。朗读时提前加载后续文字，但不提前移动画面。继续时从语音引擎最后回报的位置重读；若未提供位置，则从本页开头重读。在线语音可能向服务商发送文字。',
  'Narration voice (applies to unqueued text)': '朗读角色（尚未排队的文字生效）',
  'Narration speed (applies to unqueued text):': '朗读速度（尚未排队的文字生效）：',
  'Changes apply to unqueued text. Pause and continue to apply immediately.': '修改对尚未排队的文字生效。暂停后继续，可立即应用。',
  'Audio first: continuous text spans multiple pages. Glasses follow speech without interrupting audio. Voices without position events use approximate page timing. Online voices may send text to their provider.': '音频优先：一次连续朗读多页文字，眼镜跟随语音翻页，不打断声音。语音不提供位置事件时使用估算翻页。在线语音可能向服务商发送文字。',
  'Audio priority: estimated page tracking (voice provides no position).': '音频优先：当前使用估算跟读（语音未提供位置）。',
  'Audio priority: following voice position.': '音频优先：根据语音位置跟读。',
  'Audio continues; glasses page tracking is delayed.': '音频继续播放；眼镜跟读暂时延迟。',
  'Paused. Continue resumes at the last reported word or the start of the estimated current sentence.': '已暂停。继续时从上次回报的词接读；若无位置回报，则从估算的当前句开头重读。',
  'One page is queued ahead. When this page ends, speech continues while the glasses turn; audio may lead the display slightly. Online voices may send text to their provider.': '提前排队下一页语音。当前页读完后，接着朗读并同时让眼镜翻页；声音可能稍早于画面。在线语音可能向服务商发送文字。',
  'Choose a system voice. Changes apply to the next page; online voices may send text to their provider.': '可选择系统提供的朗读角色，切换后下一页生效。在线语音可能向服务商发送文字。',
  'Speech timed out. Tap Continue to retry the unread text.': '朗读超时，点击继续重读未完成的内容。',
  'Paused. Continue resumes at the last reported word, or restarts the page if unavailable.': '已暂停，继续时从最后回报的文字位置重读；若无位置回报，则从本页开头重读。',
  'Narration voice (applies to the next sentence)': '朗读角色（下一句生效）',
  'Automatic (match text language)': '自动选择（匹配正文语言）',
  'Loading system voices…': '正在加载系统语音…',
  'Storage timed out': '存储访问超时',
  'Local voice': '本地语音', 'Online voice': '在线语音',
  'Saved voice unavailable (using automatic)': '已保存的角色暂不可用（使用自动选择）',
  'No voice list is available. Reading uses the system default voice.': '系统暂未提供角色列表，朗读将使用系统默认语音。',
  'Choose a system voice. Changes apply to the next sentence; online voices may send text to their provider.': '可选择系统提供的朗读角色，切换后下一句生效。在线语音可能向服务商发送文字。',
  'Could not restore the saved voice: {0}': '无法恢复已保存的朗读角色：{0}',
  'Could not save the selected voice: {0}': '无法保存朗读角色：{0}',
  'Narration is available only in Page Turn mode.': '朗读仅在翻页模式下可用，请先切换阅读模式。',
  'In Page Turn mode, the glasses stay on the current page until all its text has been read. Automatic timed page turns stay paused. Uses system/browser voices; online voices may send text to their provider. Continue restarts the paused sentence without turning the page.': '仅在翻页模式下朗读：当前整页读完后，眼镜才翻到下一页，期间暂停定时翻页。使用系统或浏览器语音，在线语音可能向服务商发送文字。继续时重读暂停的句子，不会翻页。',
  'Invalid glasses page range': '眼镜返回的页面范围无效',
  'Smart Reader': 'Smart Reader', 'BOOK': '书籍',
  'Connecting to glasses…': '正在连接眼镜…', 'My Library': '我的书架',
  'Files are stored by the app. Storage usage will appear here.': '文件由应用保存，此处显示存储用量。',
  'Import a file to start reading': '导入文件，开始阅读',
  'Your phone stores the book; your glasses lay out and scroll the text.': '手机保存书籍，眼镜负责文字排版与滚动。',
  'Contents': '目录', 'Bookmarks': '书签', 'Bookmarked': '已添加书签', 'Delete': '删除', 'Close': '关闭',
  'Delete book?': '删除书籍？', 'Cancel': '取消',
  'Delete bookmark?': '删除书签？',
  "Your reading progress won't change.": '删除书签不会影响阅读进度。',
  "Your reading progress and bookmarks will also be deleted. This can't be undone.": '阅读进度和书签也将一并删除，此操作无法撤销。',
  'EPUB illustration': 'EPUB 插图', 'Full Text': '全文', '[Illustration]': '[插图]',
  'Previous Page': '上一页', 'Previous Line': '上一行', 'Next Line': '下一行', 'Next Page': '下一页',
  'Prev page': '上一页', 'Prev line': '上一行', 'Next page': '下一页', 'Next line': '下一行',
  'Auto-turn': '自动翻页', 'Auto-scroll': '自动滚动',
  'Pause Auto-scroll': '暂停自动滚动', 'Resume Auto-scroll': '继续自动滚动',
  'Pause Auto-turn': '暂停自动翻页', 'Resume Auto-turn': '继续自动翻页',
  'Glasses Font': '眼镜字号', 'Standard': '标准', 'Large': '大号', 'Reading Mode': '阅读模式',
  'Scroll': '滚动', 'Page Turn': '翻页', 'Scroll Speed': '滚动速度', 'Slow': '慢速', 'Fast': '快速',
  'Page Interval': '翻页间隔', 'Send to Glasses': '发送到眼镜',
  'Narration': '朗读', 'Read Aloud': '朗读', 'Test Voice': '测试语音',
  'Read from Current Position': '从当前位置朗读', 'Pause Narration': '暂停朗读',
  'Continue Narration': '继续朗读', 'Stop Speech': '停止朗读',
  'Narration speed (applies to the next sentence):': '朗读速度（下一句生效）：',
  'Open a book, then start narration.': '打开书籍后即可开始朗读。',
  'Initializing local library…': '正在初始化本地书架…',
  'Follow along on the glasses: text moves to each short sentence before it is spoken. Automatic scrolling stays paused. Uses system/browser voices; online voices may send text to their provider. Continue restarts the paused sentence.': '眼镜跟读：先显示对应短句，再开始朗读，期间暂停自动滚动。使用系统或浏览器语音，在线语音可能向服务商发送文字。继续时从当前句重新开始。',
  'Glasses Connected': '眼镜已连接', 'Glasses Disconnected': '眼镜已断开', 'Bridge Ready': '通信已就绪',
  'Connection Timed Out · Retry': '连接超时 · 重试',
  'Connect the glasses and send the book before starting follow-along.': '请先连接眼镜并发送书籍，再开始跟读。',
  'Import and open a file first.': '请先导入并打开文件。',
  'Wait for the current text to load, then retry.': '请等待当前文字加载完成后重试。',
  'Opening the app file picker…': '正在打开文件选择器…', 'Import cancelled.': '已取消导入。',
  'The file is open on the phone, but the glasses plugin is unavailable.': '手机已打开文件，但眼镜插件不可用。',
  'Reading session sent. Waiting for the glasses to request text…': '已发送阅读请求，等待眼镜获取正文…',
  'Reading session sent. Waiting for the device to connect.': '阅读请求已发送，等待设备连接。',
  'The glasses received EPUB content for local layout.': '眼镜已收到 EPUB 内容，正在本地排版。',
  'The glasses received a temporary text window for local layout and scrolling.': '眼镜已收到文字，正在本地排版与滚动。',
  'Preparing EPUB illustration for the glasses…': '正在为眼镜处理 EPUB 插图…',
  'Bookmark saved on the phone.': '书签已保存到手机。', 'Bookmark deleted.': '书签已删除。',
  'No bookmarks yet. Double-click the primary glasses button to add one.': '暂无书签，双击眼镜主按键可添加书签。',
  'File removed from the phone library.': '文件已从手机书架移除。',
  'Built-in guides cannot be removed.': '内置使用说明无法删除。',
  'The file was not removed from the phone library.': '未能从手机书架移除文件，请重试。',
  'Bridge ready. You can now import a TXT or EPUB file.': '通信已就绪，可以导入 TXT 或 EPUB 文件。',
  'Library ready. Import a TXT or EPUB file to start reading.': '书架已就绪，导入 TXT 或 EPUB 开始阅读。',
  'Browser TTS is not supported by this WebView.': '当前 WebView 不支持浏览器语音朗读。',
  'Browser TTS API exists, but no voices are listed yet. Try the default voice.': '浏览器支持朗读，但尚未提供语音列表，请尝试默认语音。',
  'Speech stopped.': '朗读已停止。', 'No preview text. Import a book or use Test Voice.': '暂无预览文字，请导入书籍或测试语音。',
  'Speech timed out. Check the device TTS engine.': '朗读超时，请检查设备语音引擎。',
  'Speech completed.': '朗读完成。', 'Waiting for the browser speech engine…': '正在等待浏览器语音引擎…',
  'No speech start event within 10 seconds. Check the device TTS engine.': '10 秒内未开始朗读，请检查设备语音引擎。',
  'system default': '系统默认', 'unknown error': '未知错误', 'unavailable': '不可用', 'unknown': '未知',
  'Speech timed out. Tap Continue to retry this sentence.': '朗读超时，点击继续以重读当前句。',
  'Paused.': '已暂停。',
  'Starting speech…': '正在开始朗读…', 'Reading…': '正在朗读…', 'Book finished.': '全书朗读完毕。',
  'Speech did not start. Tap Continue to retry.': '朗读未启动，点击继续重试。',
  'Loading next text…': '正在加载后续文字…', 'Narration stopped.': '朗读已停止。',
  'Paused. Continue restarts the current sentence.': '已暂停，继续时从当前句重新开始。',
  'Ready to read.': '可以开始朗读。', 'Browser TTS is unavailable.': '浏览器语音朗读不可用。',
  'Aligning glasses text…': '正在对齐眼镜文字位置…', 'Reading interrupted': '阅读已中断',
  'Connect the glasses and open the book first': '请先连接眼镜并打开书籍',
  'Glasses did not confirm the text position. Update the glasses reader or reconnect': '眼镜未确认文字位置，请更新眼镜阅读插件或重新连接',
  'The spoken text does not fit on the glasses page': '当前朗读文字超出眼镜页面范围',
  'Reading position changed. Start narration from the new position.': '阅读位置已改变，请从新位置开始朗读。',
  'Glasses reading position changed. Start narration again to follow it.': '眼镜阅读位置已改变，请重新开始跟读。',
  'Reading controls changed. Start narration from the current position.': '阅读设置已改变，请从当前位置开始朗读。',
  'Paused while the page is hidden. Tap Continue when you return.': '页面不可见，朗读已暂停，返回后点击继续。',
  'Speech stopped because the page is hidden.': '页面不可见，朗读已停止。',
  'Runtime paused. Continue after returning to the plugin.': '插件运行已暂停，请返回插件后继续。',
  'Glasses disconnected. Reconnect before continuing.': '眼镜已断开，请重新连接后继续。',
  'Canvas rendering is unavailable': '画布渲染不可用', 'EPUB image decoding failed': 'EPUB 图片解码失败',
  'The requested reading cursor is no longer available': '请求的阅读位置已不可用',
  'Invalid next text window': '后续文字数据无效', 'Bridge bootstrap timed out': '通信初始化超时',
  'TXT file is empty': 'TXT 文件为空', 'TXT file has no readable text': 'TXT 文件没有可读文字',
  'Could not decode the TXT stream': '无法解码 TXT 数据',
  'Could not decode a readable TXT window': '无法解码当前 TXT 文字',
  'Could not align the TXT window boundary': '无法对齐 TXT 文字边界',
  'TXT line decoding did not preserve source boundaries': 'TXT 解码后的行边界不匹配',
  'Host file stream ended before its declared size': '文件数据提前结束，长度不足',
  'Host file stream ended before its declared range': '文件数据不完整',
  'Host returned an invalid binary file stream': '应用返回的文件数据流无效',
  'Host returned an invalid file stream ticket': '应用返回的文件读取凭据无效',
  'Host failed to remove the duplicate imported file': '应用无法移除重复导入的文件',
  'Host returned a file without a valid name': '应用返回的文件名无效',
  'Host returned a file without a valid size': '应用返回的文件大小无效',
  'A non-empty chapter index is required': '章节索引不能为空',
  'Chapter index entry is too large': '章节索引条目过大', 'Invalid persistent file ID': '文件标识无效',
  'Encrypted or DRM-protected EPUB files are not supported': '不支持加密或 DRM 保护的 EPUB 文件',
  'The selected file is not a valid EPUB': '所选文件不是有效的 EPUB',
  'EPUB container does not declare a package document': 'EPUB 缺少包描述文件',
  'Fixed-layout EPUB is not supported by this reader': '当前阅读器不支持固定版式 EPUB',
  'EPUB does not contain readable spine documents': 'EPUB 没有可读的正文文档',
  'EPUB has no readable content': 'EPUB 没有可读内容', 'EPUB image is unavailable or unsupported': 'EPUB 插图不可用或格式不支持',
  'EPUB content changed after it was indexed': 'EPUB 内容与已保存的索引不一致',
  'EPUB ZIP directory is missing': 'EPUB 缺少 ZIP 目录', 'ZIP64 EPUB files are not supported': '不支持 ZIP64 格式的 EPUB',
  'EPUB ZIP directory exceeds the supported limit': 'EPUB 的 ZIP 目录超出大小限制',
  'EPUB ZIP directory is malformed': 'EPUB 的 ZIP 目录格式错误', 'EPUB ZIP entry is truncated': 'EPUB 的 ZIP 条目不完整',
  'Encrypted EPUB resources are not supported': '不支持加密的 EPUB 资源',
  'EPUB ZIP local header is malformed': 'EPUB 的 ZIP 文件头格式错误',
  'EPUB ZIP entry exceeds file bounds': 'EPUB 的 ZIP 条目超出文件范围',
  'EPUB section index is unavailable': 'EPUB 分节索引不可用',
  'This WebView does not support EPUB ZIP decompression': '当前 WebView 不支持 EPUB ZIP 解压',
  'Host returned an invalid EPUB file stream ticket': '应用返回的 EPUB 读取凭据无效',
  'Host returned an invalid EPUB binary stream': '应用返回的 EPUB 数据流无效',
  'Host EPUB stream ended before its declared range': 'EPUB 文件数据不完整',
  'EPUB ZIP integer is truncated': 'EPUB ZIP 数值字段不完整',
  'Image transfer was replaced': '图片传输已被替换', 'Reader closed': '阅读器已关闭',
  'Reading session changed': '阅读会话已改变',
  'not-allowed': '未获朗读权限', 'audio-busy': '音频设备忙', 'network': '网络异常',
  'synthesis-unavailable': '语音合成不可用', 'language-unavailable': '不支持该朗读语言',
  'voice-unavailable': '所选语音不可用',
  'EPUB resource is missing: {0}': 'EPUB 缺少资源：{0}', 'EPUB resource is too large: {0}': 'EPUB 资源过大：{0}',
  'Unsupported EPUB ZIP compression method: {0}': '不支持的 EPUB ZIP 压缩方式：{0}',
  'EPUB resource has an invalid size: {0}': 'EPUB 资源大小无效：{0}',
  'Unable to decode TXT file{0}': '无法解码 TXT 文件{0}',
  '{0} books': '{0} 本书', '{0} book': '{0} 本书', '{0}s': '{0}秒',
  'Storage used: {0} / {1}\nAvailable space: {2}': '存储空间：{0} / {1}\n剩余空间：{2}',
  'Indexing {0} "{1}" from the binary stream…': '正在建立 {0}《{1}》索引…',
  'Indexing "{0}": {1}%': '正在建立《{0}》索引：{1}%',
  'Opened "{0}" with {1} contents entries{2}.': '已打开《{0}》，包含 {1} 个目录条目{2}。',
  ' and {0} illustrations': '，以及 {0} 张插图',
  '"{0}" is already in the library.': '《{0}》已在书架中。',
  'EPUB imported successfully with {0} supported illustrations.': 'EPUB 导入成功，包含 {0} 张支持的插图。',
  'TXT imported successfully. Detected encoding: {0}.': 'TXT 导入成功，检测到编码：{0}。',
  'Illustration sent ({0}).': '插图已发送（{0}）。', 'image {0}': '图片 {0}',
  'Delete bookmark at {0}': '删除 {0} 处的书签',
  'Remove "{0}" from the phone library?': '从手机书架移除《{0}》？',
  'File removal failed: {0}': '移除文件失败：{0}',
  'File removed, but library refresh failed: {0}': '文件已移除，但书架刷新失败：{0}',
  'Browser TTS: {0} voices available. Click Test Voice to verify playback.': '浏览器提供 {0} 种语音，点击测试语音验证播放。',
  'Speaking: {0} ({1}).': '正在朗读：{0}（{1}）。',
  'Reading · {0}× · {1}': '正在朗读 · {0}倍速 · {1}',
  'Speech failed: {0}. Tap Continue to retry.': '朗读失败：{0}。点击继续重试。',
  'Follow-along failed: {0}. Tap Continue to retry.': '跟读失败：{0}。点击继续重试。',
  'Speech failed: {0}.': '朗读失败：{0}。', 'Speech failed: {0}': '朗读失败：{0}',
  'Cannot read the book: {0}': '无法读取书籍：{0}',
  'Illustration preview failed: {0}': '插图预览失败：{0}', 'Import failed: {0}': '导入失败：{0}',
  'Send failed: {0}': '发送失败：{0}', 'Failed to send illustration: {0}': '插图发送失败：{0}',
  'Failed to save reading progress: {0}': '保存阅读进度失败：{0}', 'Failed to send text: {0}': '文字发送失败：{0}',
  'Control failed: {0}': '操作失败：{0}', 'Chapter sync failed: {0}': '章节同步失败：{0}',
  'Bookmark deletion failed: {0}': '删除书签失败：{0}', 'Local library unavailable: {0}': '本地书架不可用：{0}',
  'Glasses Bridge unavailable: {0}. Tap the top-right button to retry.': '眼镜通信不可用：{0}。点击右上角按钮重试。',
  'Glasses did not acknowledge image tile {0}': '眼镜未确认第 {0} 个图片分块',
  'Glasses rejected image tile {0} (status {1})': '眼镜拒绝第 {0} 个图片分块（状态 {1}）',
};

const patterns = Object.entries(messages).filter(([key]) => key.includes('{')).map(([key, value]) => {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\{\d+\\\}/g, '([\\s\\S]*?)');
  return { match: new RegExp(`^${escaped}$`), value, key };
});

export function translate(text, locale = language(), depth = 0) {
  if (locale !== 'zh-CN' || typeof text !== 'string') return text;
  if (Object.hasOwn(messages, text)) return messages[text];
  for (const { match, value, key } of patterns) {
    const found = match.exec(text);
    if (found) return value.replace(/\{(\d+)\}/g, (_, index) => {
      const part = found[Number(index) + 1];
      // Only nested diagnostics are translated; titles and book contents are opaque.
      return depth < 3 && /failed|unavailable|Cannot read|^Reading ·|^Speaking:/.test(key.split('{')[0])
        ? translate(part, locale, depth + 1) : part;
    });
  }
  return text; // Preserve unknown system diagnostic detail verbatim.
}

// Capture only original static HTML nodes, not subsequently inserted novel text.
export function localizeStatic(root = document) {
  const entries = [];
  const walker = root.createTreeWalker(root.documentElement, 4);
  while (walker.nextNode()) {
    const node = walker.currentNode, key = node.nodeValue.trim();
    if (Object.hasOwn(messages, key) || /^\d+(?: books|s)$/.test(key)) {
      const original = node.nodeValue;
      entries.push({ read: () => node.nodeValue, write: v => { node.nodeValue = v; }, original, key, last: original });
    }
  }
  for (const node of root.querySelectorAll('[aria-label], [alt]')) {
    for (const attribute of ['aria-label', 'alt']) {
      const key = node.getAttribute(attribute);
      if (Object.hasOwn(messages, key)) entries.push({ read: () => node.getAttribute(attribute),
        write: v => node.setAttribute(attribute, v), original: key, key, last: key });
    }
  }
  return () => {
    root.documentElement.lang = language();
    for (const entry of entries) {
      if (entry.read() !== entry.last) continue;
      entry.last = entry.original.replace(entry.key, translate(entry.key));
      entry.write(entry.last);
    }
  };
}
