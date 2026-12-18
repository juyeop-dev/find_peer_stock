import { useEffect, useRef } from "react";
import { useMobile } from "../components/MobileLayout";
import { Navigate, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { HomePage } from "../pages/HomePage";
import { StockPage } from "../pages/StockPage";
import { NewHighPage } from "../pages/NewHighPage";
import { TurnoverPage } from "../pages/TurnoverPage";
import { ReboundPage } from "../pages/ReboundPage";
import { SemiconductorPage } from "../pages/SemiconductorPage";
import { SemiconductorTrendsPage } from "../pages/SemiconductorTrendsPage";
import { SemiconductorStockPage } from "../pages/SemiconductorStockPage";
import { CreditBalancePage } from "../pages/CreditBalancePage";
import { CalendarHistoryPage } from "../pages/CalendarHistoryPage";
import { MarketStockPage } from "../pages/MarketStockPage";
import { SectorRankingsPage } from "../pages/SectorRankingsPage";
import { SectorExplorerPage } from "../pages/SectorExplorerPage";
import { InvestorFlowsPage } from "../pages/InvestorFlowsPage";
import { ChartReplayPage } from "../pages/ChartReplayPage";
import "../styles/newHighs.css";
import "../styles/semiconductor.css";

function Navigation() {
  const small = useMobile();
  const menu = useRef<HTMLDialogElement>(null);
  const location = useLocation();
  useEffect(() => {
    if (menu.current?.open) {
      menu.current.close();
      window.scrollTo(0, 0);
    }
  }, [location]);
  const links = (
    <div className="siteNavLinks">
      <NavLink to="/" end>Peer 비교</NavLink>
      <NavLink to="/charts">차트 리플레이</NavLink>
      <NavLink to="/new-highs">신고가 캘린더</NavLink>
      <NavLink to="/turnover">거래대금 캘린더</NavLink>
      <NavLink to="/rebounds">일일 반등</NavLink>
      <NavLink to="/calendar-history">누적 기록</NavLink>
      <NavLink to="/sector-stocks">섹터별 종목</NavLink>
      <NavLink to="/sectors">섹터 상승률</NavLink>
      <NavLink to="/sector-trends">섹터별 추이</NavLink>
      <NavLink to="/credit-balance">신용 잔고</NavLink>
      <NavLink to="/investor-flows">투자자 수급</NavLink>
    </div>
  );
  return <nav className="siteNav" aria-label="주 메뉴">
    <NavLink className="siteBrand" to="/">STOCK PEER<span>마켓 노트</span></NavLink>
    {small ? <>
      <button className="menuToggle" type="button" aria-haspopup="dialog" onClick={() => menu.current?.showModal()}>전체 메뉴　☰</button>
      <dialog ref={menu} className="mobileMenu" aria-label="전체 메뉴">
        <div><strong>전체 메뉴</strong><button type="button" onClick={() => menu.current?.close()}>닫기 ✕</button></div>
        {links}
      </dialog>
    </> : links}
  </nav>;
}

export function App() {
  return (
    <>
      <Navigation />
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/charts" element={<ChartReplayPage />} />
        <Route path="/stocks/:ticker" element={<StockPage />} />
        <Route path="/market-stocks/:ticker" element={<MarketStockPage />} />
        <Route path="/new-highs" element={<NewHighPage />} />
        <Route path="/turnover" element={<TurnoverPage />} />
        <Route path="/rebounds" element={<ReboundPage />} />
        <Route path="/calendar-history" element={<CalendarHistoryPage />} />
        <Route path="/sectors" element={<SectorRankingsPage />} />
        <Route path="/semiconductors" element={<SectorExplorerPage mode="stocks" semiconductor={<SemiconductorPage />} />} />
        <Route path="/semiconductors/trends" element={<SectorExplorerPage mode="trends" semiconductor={<SemiconductorTrendsPage />} />} />
        <Route path="/sector-stocks" element={<SectorExplorerPage mode="stocks" semiconductor={<SemiconductorPage />} />} />
        <Route path="/sector-trends" element={<SectorExplorerPage mode="trends" semiconductor={<SemiconductorTrendsPage />} />} />
        <Route path="/semiconductors/:ticker" element={<SemiconductorStockPage />} />
        <Route path="/credit-balance" element={<CreditBalancePage />} />
        <Route path="/investor-flows" element={<InvestorFlowsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}
