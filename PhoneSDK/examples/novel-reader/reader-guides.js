const encoder = new TextEncoder();
export const GUIDES = [
  { fileId: 'a17e0000000000000000000000000017', name: '使用说明.txt', language: 'zh', text: `使用说明

第一章 开始阅读
　　先连接眼镜，再打开 Smart Reader。确认页面显示眼镜已连接，就可以开始阅读。

第二章 导入和阅读
　　点击导入，选择手机上的 TXT、EPUB 或带文字层的 PDF 文件。在书架中打开文件，点击发送到眼镜，即可在眼镜上阅读。
请保留书籍原文件。卸载 MemoMind 应用或清除应用数据后，需要重新导入书架中的书籍。
根据阅读习惯调整字体大小，选择滚动或翻页模式。想边听边看时，请使用翻页模式，眼镜上的文字会跟随朗读自动翻页。

第三章 朗读设置
　　选择翻页模式，开启自动朗读，或点击“从当前位置朗读”开始听书。
手机和眼镜会突出显示当前朗读的句子；部分语音的跟随位置为估算。
可选择系统语音或在线语音，调整角色和语速；在线语音需要网络连接。
点击正文下方的中间按钮暂停或继续朗读，也可以单击眼镜主按键。在手机上翻页时，朗读会从新页开始；如果已暂停，翻页后仍保持暂停。点击“停止朗读”即可结束听书。
只想听书时，可关闭眼镜显示，声音仍会继续播放。

第四章 眼镜按键
　　单击主按键：朗读中或朗读暂停时，暂停或继续朗读；没有开启朗读时，暂停或继续自动滚动、自动翻页。
双击主按键：保存当前位置为书签，需要手机连接并正常运行插件。
三击主按键打开目录。单击向下选，双击向上选，三击从选中章节开头阅读。圆点表示当前章节，书签图标表示该章有书签。
在目录中长按可返回原处，30 秒不操作也会自动返回。浏览目录时朗读会暂停，返回后按原来的状态继续。
也可以用鼠标中键、手柄 Y 键或键盘菜单键打开目录，再按屏幕下方的提示操作。三击和外接按键需要眼镜固件支持。
长按主按键：出现退出倒计时后继续按住，倒计时结束即退出；倒计时未结束时松开，可取消退出。
如果配件和宿主支持方向键、滚轮或翻页键：上键、向上滚动向上移动一行，在当前页顶部时返回上一页；下键、向下滚动向下移动一行；上一页、下一页键按页移动。
左键、右键：请求手机跳到上一个、下一个目录条目。
返回键、主页键：立即退出。只有宿主实际映射并上报的配件按键才会生效，普通头动不会触发这些操作。
使用配件按键改变阅读位置可能会停止朗读，需要时点击“从当前位置朗读”重新开始。

第五章 使用提示
　　通过目录可以快速跳转章节，添加书签可以标记想再读的位置，不需要的书签可随时删除。书籍和阅读进度会保存在书库中，方便下次接着读。
如果没有声音，请检查手机音量和眼镜连接；使用在线语音时，还需确认网络正常。若未自动播放，可点击朗读或继续，并查看页面底部的提示。
如果朗读效果不理想，请尝试切换语音角色或朗读引擎。
有问题或建议，欢迎联系我。` },
  { fileId: 'a17e0000000000000000000000000018', name: 'User Guide.txt', language: 'en', text: `User Guide

Chapter 1 Getting started
　　Connect your glasses, open Smart Reader, and check that the page shows the glasses are connected.

Chapter 2 Import and read
　　Tap Import and choose a TXT, EPUB or text-based PDF file on your phone. Open the file in your library and tap Send to Glasses to read it on your glasses.
Keep the original book files. If you uninstall MemoMind or clear its app data, you will need to import your books again.
Adjust the font size and choose Scroll or Page Turn mode to suit your reading style. To listen and read together, use Page Turn mode. The text on your glasses turns pages automatically as the narration progresses.

Chapter 3 Narration settings
　　Choose Page Turn mode, then enable automatic narration or tap Read from Current Position to start listening.
Your phone and glasses highlight the current spoken sentence; position tracking is approximate for some voices.
Choose system or online speech and adjust the voice and speed. Online speech requires an internet connection.
Use the center button below the text or single-click the glasses primary button to pause or resume. Turning a page on your phone starts narration from the new page if it was playing, or keeps it paused. Tap Stop Speech to end narration.
To listen without text on your glasses, turn off glasses display. Audio will continue.

Chapter 4 Glasses buttons
　　Primary single click: pause or continue narration when narration is active or paused; otherwise pause or resume automatic scrolling or page turns.
Primary double click: save a bookmark at the current position. The phone must be connected with the plugin running.
Triple-click to open Contents. Click once to move down, twice to move up, and three times to open the selected chapter from the beginning. A dot marks the current chapter, and a bookmark marks a chapter with saved positions.
Hold to return to your place, or wait 30 seconds. Narration pauses while browsing and resumes only if it was playing before.
You can also open Contents with the middle mouse button, gamepad Y or the keyboard Menu key. Follow the hints at the bottom. Triple-click and accessory controls require compatible glasses firmware.
Primary long press: keep holding after the exit countdown appears to exit when it finishes. Release before it finishes to cancel exit.
When supported by the accessory and host mapping, Up / Scroll Up moves up one line, or returns to the previous page at the top; Down / Scroll Down moves down one line. Page Up / Page Down moves one page.
Left / Right requests the previous / next contents entry from the phone.
Back / Home exits immediately. Accessory controls work only when mapped and delivered by the host. Ordinary head movement does not trigger these actions.
Moving with accessory buttons may stop narration. Tap Read from Current Position to start again if needed.

Chapter 5 Tips
　　Use the contents list to jump to a chapter. Add bookmarks to mark places you want to revisit, and delete them when no longer needed. Your books and reading progress are saved in the library for next time.
If there is no sound, check your phone volume and glasses connection. Online speech also needs a working network connection. If playback does not start automatically, tap Read or Continue and check the status message at the bottom of the page.
If narration does not sound right, try another voice or speech engine.
Please feel free to contact me with any questions, problems, or suggestions.` },
];
export function guideForLanguage(tag) { return GUIDES[/^zh(?:[-_]|$)/i.test(tag) ? 0 : 1]; }
export function guideFiles() {
  return GUIDES.map(guide => ({ fileId: guide.fileId, name: guide.name, extension: 'txt',
    size: encoder.encode(guide.text).length, importedAt: '2026-12-17T00:00:00Z' }));
}
export function guideStream(guide, { offset = 0, length } = {}) {
  const bytes = encoder.encode(guide.text);
  length ??= bytes.length - offset;
  return { fileId: guide.fileId, size: bytes.length, offset, length,
    stream: new Blob([bytes.slice(offset, offset + length)]).stream() };
}
