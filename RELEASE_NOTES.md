## What's new in v1.3.3

Since v1.3.2:

- **Linked extraction is no longer in beta.** It sits at the top of the tool list under the heading "Linked extraction".
- **Darker red in the documents.** The red tool names, icon labels, markers and dropdown choices are now a darker red (#c00000) that is easier to read, especially on the grey dropdown chips.
- **Heading spacing.** A page's own small headings ("Step 1", "Step 2") no longer get the large space above them that is meant for activity titles. This was mostly in the Clean course document, and also in the Course content document for very large pages.
- **New tagline.** The banner now reads "Canvas courses to Google Docs and Sheets".

## What's new in v1.3.2

Since v1.3.1:

- **Security updates.** The parts the app is built from are updated to versions with the latest security fixes, including the part that writes the .xlsx copy of the settings tables.
- **Linked extraction says when a file was not made.** If Canvas does not return the quizzes or rubrics, the message now says that file was not made and to run Quiz extraction or Rubric extraction on its own, instead of listing it with the finishing touches.
- **Choose from my courses, for account admins.** The list loads faster, unpublished courses in your accounts are included, and one account that cannot be read no longer empties the whole list. When the list is cut short, a note above it says so and what to do.
- **Select Day dropdown only on Canvas text headers.** A "Due by Friday" heading inside a page's own text is left as written.
- **Easier to use at large text sizes.** In a small window or at a large text size, the banner gets smaller so the tools keep their room, and the title no longer breaks onto one word per line.
- **Clearer wording.** The Help Center explains the Select Day and Display header as: dropdowns, and the messages about missing finishing touches name the section headings too. Screen readers hear the tool groups as sub-headings, and course groups as "Fall 2026, 12" instead of "Fall 202612".
- **A long page no longer slows the app down.** A page with thousands of line breaks used to stall the app for several seconds.

## What's new in v1.3.1

Since v1.3.0:

- **Course export (.imscc) and Markdown extraction removed.** These two tools are no longer part of the app. Everything else in v1.3.0 is unchanged. If you used either one, contact Greg Snow (gregsnow@boisestate.edu).

## What's new in v1.3.0

Since v1.2.0:

- **Linked extraction (beta).** One run makes the course content document, the settings tables, the quiz questions and the rubrics as Google files that link to each other: each activity links to its settings tab, quiz and rubric. It is at the top of the tool list.
- **Two new tools that save to your computer.** **Markdown extraction** saves the course as a folder of text files. **Course export (.imscc)** saves the whole course as one file you can import into another Canvas course.
- **Quiz extraction follows the Template Quiz.** Questions, answers and feedback are laid out as the Template Quiz shows them, in 11-point Arial, with "Classic Quiz" or "New Quiz" under each quiz title and the survey line under a survey's title. New Quizzes are now read in full, including fill-in-the-blank answers, matching pairs and numeric answers. The Help Center links to the Template Quiz.
- **"Due by" headings work like the Blueprint.** The day is a **Select Day** dropdown, set to the day Canvas names, and each heading ends with the **Display header as:** dropdown, set to "Text Header in Canvas" or "Unpublished Text Header in Canvas". Other Canvas text headers, such as "Readings and Multimedia", are drawn the same way, with the blue lines above and below.
- **Settings tables.** Tabs are named after their module and coloured as in the eCampus template (assignments blue, discussions green, quizzes red). An Extraction Info tab records the course and when it was extracted, and the template links ask which Google account to use.
- **More courses in Choose from my courses.** If you administer a Canvas account, its courses are listed too, with an Admin badge.
- **A new look.** A new banner and workflow icons, to match Canvas Rubric Creator. "Part of the IDS TOOLKIT" no longer slips under the window buttons at small text sizes, or runs into the title at large ones. When there is no room for it, it is left out.
- **Steadier and safer.** Clearer error messages that say what to do next, a Try again button, Stop that responds straight away, and your extraction tools and chosen course stay in place if the Google sign-in drops. Downloads and links from Canvas are checked more strictly, and the app is updated to a newer, patched version of Electron.
- **Mac.** The Apple Silicon version now opens normally after the usual first-launch step.

## What's new in v1.2.0

Since v1.1.1:

- **Clean course document.** A readable copy of the course without the Blueprint markup: a contents list that jumps to each activity, the real due dates, and optional page breaks. It saves as a Google Doc or an .html file.
- **Choose from my courses.** Pick a course from a searchable list instead of pasting an address. Each course shows your role by its Canvas name, such as Teacher, Designer or Course Administrator. The Validate button now shows clearly whether the course has been checked.
- **Dropdown smart chips in the Google Doc.** In the Course content document, the Canvas tool name on each tool line (Page, Assignment, Quiz…) and each Blueprint icon label on a heading ([List Icon], [Video Icon]…) is a dropdown, like in the Blueprint template. The black dot after tool names is gone: a Page line is just the dropdown, and assignment, discussion and quiz lines read "…; Link to settings tab".
- **Videos and broken links.** Embedded YouTube, Panopto and Vimeo videos used to disappear from Google Docs. Now each one shows up with a link to the video, using the video's own title: as a small video card in the Clean course document, and as an "Embed video:" line in the Course content document. Links that cannot work are highlighted in light red, and so are YouTube and Vimeo videos that have been deleted. To find those, the app asks YouTube and Vimeo whether a video still exists and sends only the video's public address.
- **More ways to pick content.** In the Course content and Clean course document pickers, each module has an **Everything in this module** checkbox that selects or clears all of its items at once. You can also choose the home page and syllabus on their own, and a final group lists published content that is not in any module.
- **Clearer messages, safer handling.** Plain-English error messages, a clearer Google sign-in with a Cancel button, and a prompt before your Canvas token is sent to a site other than Boise State's.
- **Staying signed in to Google.** Google sign-in used to expire after about a week. That should be fixed in this version, but it is unproven: we will not know for sure until a week has passed. If you are signed out again after a week, please tell Greg Snow (gregsnow@boisestate.edu). If you were signed in before updating, signing out and back in once is the surest way to get the longer sign-in.

Also in this version: document titles show the course address and extraction time, saved files are named after the course and open in your Downloads folder, and several smaller fixes.

[Everything that changed in this version](https://github.com/extrasnow75-bit/canvas-extractor-tools/blob/master/docs/whats-new-1.2.0.md)
