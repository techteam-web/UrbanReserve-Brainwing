// 24×24 line icons, drawn with a 1.4px stroke by <Icon>
const ICON_PATHS = {
  school: 'M3 9l9-5 9 5-9 5-9-5zm4 2.5V16c0 1.5 2.5 3 5 3s5-1.5 5-3v-4.5M21 9v6',
  hospital: 'M10 4h4v6h6v4h-6v6h-4v-6H4v-4h6z',
  mall: 'M5 8h14l-1 12H6L5 8zm4 0V6a3 3 0 016 0v2',
  club: 'M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6-4.5-4.2 6.1-.7z',
  road: 'M8 21L11 3M16 21L13 3M12 7v2M12 13v2',
  // a train from the front, on its rails (the railway station)
  rail: 'M8 3h8a3 3 0 013 3v8a3 3 0 01-3 3H8a3 3 0 01-3-3V6a3 3 0 013-3zM5 10h14M9 13.5h.01M15 13.5h.01M8 17l-2 4M16 17l2 4',
  // a train on its raised track (the metro)
  metro: 'M3 20h18M8 3h8a3 3 0 013 3v7H5V6a3 3 0 013-3zM5 9h14M9 11h.01M15 11h.01M7 13v7M17 13v7',
  // a plane from above, nose up
  airport: 'M12 3c.9 0 1.5.8 1.5 1.8V9.5l7 4.2v1.8l-7-2.2v4.4l2.2 1.6v1.5L12 20l-3.7.8v-1.5l2.2-1.6v-4.4l-7 2.2v-1.8l7-4.2V4.8C10.5 3.8 11.1 3 12 3z',
  plan: 'M4 4h16v16H4zM4 11h7V4M11 11v4M15 20v-6h5M15 11h5',
  spark: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M18 6l-2.5 2.5M8.5 15.5L6 18',
  compare: 'M4 5h7v14H4zM13 5h7v14h-7M8 9v6M16 9v6',
  // a tower with a tick on it (the builder's delivered towers, the Location map's Portfolio)
  portfolio: 'M6 20.5V5.5L12 3l6 2.5v15M3.5 20.5h17M9.5 8.5h.01M14.5 8.5h.01M9.5 12h.01M14.5 12h.01M10 16.5l1.5 1.5 3-3',
  // the dock's sections
  home: 'M3.5 11.5L12 4.5l8.5 7M5.5 10v9.5h13V10M10 19.5v-5h4v5',
  overview: 'M9 4.5H7A1.5 1.5 0 005.5 6v13A1.5 1.5 0 007 20.5h10a1.5 1.5 0 001.5-1.5V6A1.5 1.5 0 0017 4.5h-2M9 3.5h6v3H9zM9 13.5l2 2 4-4.5',
  pool: 'M8.5 15.5V6a2 2 0 014 0M15.5 15.5V6a2 2 0 014 0M8.5 9h7M8.5 12.5h7M3 18.5c1.5 0 1.5-1 3-1s1.5 1 3 1 1.5-1 3-1 1.5 1 3 1 1.5-1 3-1 1.5 1 3 1',
  // a framed picture, hills and a sun (the Gallery)
  gallery: 'M4 5h16v14H4zM4 15.5l4.5-4.5 4 4 2.5-2.5 5 5M16.5 9.5a1.5 1.5 0 11-3 0 1.5 1.5 0 013 0z',
  turn: 'M12 17c-5 0-9-1.8-9-4s4-4 9-4 9 1.8 9 4c0 1.6-2.1 3-5.2 3.6M17.2 14.9l-1.4 1.7 1.7 1.4',
  pin: 'M12 21C9.5 18.9 5.5 14.6 5.5 10a6.5 6.5 0 0113 0c0 4.6-4 8.9-6.5 11zM12 12.25a2.25 2.25 0 100-4.5 2.25 2.25 0 000 4.5z',
  sheet: 'M14 3.5H7.5A1.5 1.5 0 006 5v14a1.5 1.5 0 001.5 1.5h9A1.5 1.5 0 0018 19V7.5zM14 3.5v4h4M9 12h6M9 15h6M9 18h3.5',
}

export default ICON_PATHS
