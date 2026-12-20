const ExcelJS=require('exceljs');
(async()=>{const book=new ExcelJS.Workbook();await book.xlsx.readFile('../artifacts/live-tracking-manual-test.xlsx');const sheet=book.getWorksheet(1);const outcomes={
'LT-01':['PARTIAL','API session and GPS submission passed; browser permission not verified'],
'LT-02':['NOT VERIFIED','Browser automation unavailable'],
'LT-03':['PASS','Stop returned 201; later location submission returned 403'],
'LT-04':['PARTIAL','Admin live API saw Member; dashboard browser view not verified'],
'LT-05':['PARTIAL','Manager hierarchy unit test passed; live Manager account not exercised'],
'LT-06':['PASS','Member live API returned only own employee'],
'LT-07':['NOT VERIFIED','Browser automation unavailable'],
'LT-08':['PARTIAL','Admin Socket.IO received 3 updates; marker reducer test passed; rendered marker not verified'],
'LT-09':['NOT VERIFIED','Reconnection not exercised'],
'LT-10':['PARTIAL','History returned 3 points; rendered distance and route not verified'],
'LT-11':['PARTIAL','Bulk accepted 3 points; duplicate case not exercised'],
'LT-12':['PASS','Coordinate and timestamp validation unit tests passed'],
'LT-13':['PASS','Member other employee history 403; after stop update 403'],
'LT-14':['NOT VERIFIED','Browser automation unavailable'],
'LT-15':['NOT VERIFIED','Browser automation unavailable'],
'LT-16':['NOT VERIFIED','Browser automation unavailable']};for(let row=2;row<=sheet.rowCount;row++){const id=sheet.getRow(row).getCell(1).value;if(outcomes[id]){sheet.getRow(row).getCell(4).value=outcomes[id][0];sheet.getRow(row).getCell(5).value=outcomes[id][1]}}await book.xlsx.writeFile('../artifacts/live-tracking-manual-test.xlsx')})().catch(e=>{console.error(e.message);process.exitCode=1});
