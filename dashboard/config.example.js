// Copy this file to config.js and put your own details in. config.js is never uploaded to GitHub.
window.FOH3D = {
  printerName: 'Ender-3 S1 Pro',
  host: '192.168.1.50',               // the printer's address
  bed: [220, 220],                    // mm

  // Tent sensor address, or '' if you don't have one
  tent: 'http://printer-tent.local/',

  // For the cost figures
  filamentPerKg: 18,                  // pounds
  electricityPerKwh: 0.26,            // pounds
  averageWatts: 120,

  // Weather in the corner. null = none
  weather: { lat: 51.5, lon: -0.12, place: 'London' }
};
// Every other setting is listed at the top of src/app.js. Any of them can go in here too.
