import { useState, useMemo, useCallback } from "react";

// ============================================================
// CĂN CỨ PHÁP LÝ:
// - Luật Thuế TNCN số 04/2007/QH12 (sửa đổi bổ sung)
// - Luật Thuế TNCN sửa đổi số 109/2025/QH15 (hiệu lực 01/07/2026)
// - Nghị quyết 954/2020/UBTVQH14 (mức giảm trừ gia cảnh)
// - Thông tư 111/2013/TT-BTC (hướng dẫn thi hành)
// - Luật BHXH 2014, Luật Việc làm 2013, Luật BHYT 2008 (sửa đổi)
// ============================================================

// --- BIỂU THUẾ LŨY TIẾN ---
const TAX_BRACKETS_2025 = [
  { min: 0, max: 5000000, rate: 0.05 },
  { min: 5000000, max: 10000000, rate: 0.10 },
  { min: 10000000, max: 18000000, rate: 0.15 },
  { min: 18000000, max: 32000000, rate: 0.20 },
  { min: 32000000, max: 52000000, rate: 0.25 },
  { min: 52000000, max: 80000000, rate: 0.30 },
  { min: 80000000, max: Infinity, rate: 0.35 },
];

const TAX_BRACKETS_2026 = [
  { min: 0, max: 10000000, rate: 0.05 },
  { min: 10000000, max: 30000000, rate: 0.10 },
  { min: 30000000, max: 50000000, rate: 0.20 },
  { min: 50000000, max: 100000000, rate: 0.30 },
  { min: 100000000, max: Infinity, rate: 0.35 },
];

// --- GIẢM TRỪ GIA CẢNH ---
const DEDUCTIONS = {
  2025: { self: 11000000, dependent: 4400000 },
  2026: { self: 15500000, dependent: 6200000 },
};

// --- TỶ LỆ BẢO HIỂM ---
const INSURANCE_RATES = {
  employee: { bhxh: 0.08, bhyt: 0.015, bhtn: 0.01 },
  employer: { bhxh: 0.175, bhyt: 0.03, bhtn: 0.01 },
};
const EMPLOYEE_TOTAL_RATE = 0.105;
const BASE_SALARY = 2340000;
const MAX_BHXH_BHYT = BASE_SALARY * 20; // 46,800,000
const REGIONAL_MIN = [4960000, 4410000, 3860000, 3450000];
const MAX_BHTN_MULTIPLIER = 20;

// --- HELPER FUNCTIONS ---
const fmt = (n) =>
  Number(n || 0).toLocaleString("vi-VN", {
    style: "currency",
    currency: "VND",
    maximumFractionDigits: 0,
  });

const fmtNum = (n) =>
  Number(n || 0).toLocaleString("vi-VN", { maximumFractionDigits: 0 });

function calcInsurance(grossSalary, region = 0) {
  const cappedBHXH_BHYT = Math.min(grossSalary, MAX_BHXH_BHYT);
  const maxBHTN = REGIONAL_MIN[region] * MAX_BHTN_MULTIPLIER;
  const cappedBHTN = Math.min(grossSalary, maxBHTN);

  const bhxh = cappedBHXH_BHYT * INSURANCE_RATES.employee.bhxh;
  const bhyt = cappedBHXH_BHYT * INSURANCE_RATES.employee.bhyt;
  const bhtn = cappedBHTN * INSURANCE_RATES.employee.bhtn;

  const empBhxh = cappedBHXH_BHYT * INSURANCE_RATES.employer.bhxh;
  const empBhyt = cappedBHXH_BHYT * INSURANCE_RATES.employer.bhyt;
  const empBhtn = cappedBHTN * INSURANCE_RATES.employer.bhtn;

  return {
    bhxh,
    bhyt,
    bhtn,
    total: bhxh + bhyt + bhtn,
    empBhxh,
    empBhyt,
    empBhtn,
    empTotal: empBhxh + empBhyt + empBhtn,
  };
}

function calcProgressiveTax(taxableIncome, year) {
  const brackets = year === "2026" ? TAX_BRACKETS_2026 : TAX_BRACKETS_2025;
  let tax = 0;
  let remaining = taxableIncome;
  const details = [];

  for (const bracket of brackets) {
    if (remaining <= 0) break;
    const width = bracket.max === Infinity ? remaining : bracket.max - bracket.min;
    const taxable = Math.min(remaining, width);
    const bracketTax = taxable * bracket.rate;
    tax += bracketTax;
    details.push({
      ...bracket,
      taxable,
      tax: bracketTax,
    });
    remaining -= taxable;
  }
  return { tax, details };
}

function grossToNet(gross, dependents, year, region, otherDeductions = 0, isResident = true) {
  if (!isResident) {
    const tax = gross * 0.20;
    return { gross, insurance: { total: 0 }, deductionSelf: 0, deductionDep: 0, otherDeductions: 0, taxableIncome: gross, tax, taxDetails: [], net: gross - tax };
  }

  const ins = calcInsurance(gross, region);
  const ded = DEDUCTIONS[year] || DEDUCTIONS["2025"];
  const deductionSelf = ded.self;
  const deductionDep = ded.dependent * dependents;
  const incomeAfterInsurance = gross - ins.total;
  const taxableIncome = Math.max(0, incomeAfterInsurance - deductionSelf - deductionDep - otherDeductions);
  const { tax, details } = calcProgressiveTax(taxableIncome, year);
  const net = gross - ins.total - tax;

  return {
    gross,
    insurance: ins,
    deductionSelf,
    deductionDep,
    otherDeductions,
    taxableIncome,
    tax,
    taxDetails: details,
    net,
  };
}

function netToGross(targetNet, dependents, year, region, otherDeductions = 0, isResident = true) {
  if (!isResident) {
    const gross = targetNet / 0.80;
    return grossToNet(gross, dependents, year, region, otherDeductions, isResident);
  }

  // Binary search for gross
  let lo = targetNet;
  let hi = targetNet * 3;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    const result = grossToNet(mid, dependents, year, region, otherDeductions, true);
    if (Math.abs(result.net - targetNet) < 1) {
      return { ...result, gross: mid };
    }
    if (result.net < targetNet) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const finalGross = (lo + hi) / 2;
  return grossToNet(finalGross, dependents, year, region, otherDeductions, true);
}

// --- COMPONENTS ---
const InputField = ({ label, value, onChange, type = "text", suffix, min, max, step, hint }) => (
  <div style={{ marginBottom: 12 }}>
    <label style={{ display: "block", fontSize: 13, fontWeight: 600, color: "#374151", marginBottom: 4 }}>
      {label}
    </label>
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        min={min}
        max={max}
        step={step}
        style={{
          flex: 1,
          padding: "8px 12px",
          border: "1px solid #d1d5db",
          borderRadius: 6,
          fontSize: 14,
          outline: "none",
          transition: "border-color 0.2s",
        }}
        onFocus={(e) => (e.target.style.borderColor = "#2563eb")}
        onBlur={(e) => (e.target.style.borderColor = "#d1d5db")}
      />
      {suffix && <span style={{ fontSize: 13, color: "#6b7280", whiteSpace: "nowrap" }}>{suffix}</span>}
    </div>
    {hint && <div style={{ fontSize: 11, color: "#9ca3af", marginTop: 2 }}>{hint}</div>}
  </div>
);

const SelectField = ({ label, value, onChange, options }) => (
  <div style={{ marginBottom: 12 }}>
    <label style={{ display: "block", fontSize: 13, fontWeight: 600, color: "#374151", marginBottom: 4 }}>
      {label}
    </label>
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      style={{
        width: "100%",
        padding: "8px 12px",
        border: "1px solid #d1d5db",
        borderRadius: 6,
        fontSize: 14,
        background: "white",
        outline: "none",
      }}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  </div>
);

const ResultRow = ({ label, value, highlight, sub }) => (
  <div
    style={{
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      padding: "6px 0",
      borderBottom: "1px solid #f3f4f6",
    }}
  >
    <span style={{ fontSize: sub ? 12 : 13, color: sub ? "#9ca3af" : "#4b5563", paddingLeft: sub ? 16 : 0 }}>
      {label}
    </span>
    <span
      style={{
        fontSize: highlight ? 16 : 13,
        fontWeight: highlight ? 700 : 500,
        color: highlight ? "#dc2626" : "#111827",
        fontFamily: "monospace",
      }}
    >
      {value}
    </span>
  </div>
);

const TaxBracketTable = ({ details, year }) => {
  const brackets = year === "2026" ? TAX_BRACKETS_2026 : TAX_BRACKETS_2025;
  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: "#374151", marginBottom: 6 }}>
        Chi tiết thuế lũy tiến ({year === "2026" ? "5 bậc - Luật 109/2025" : "7 bậc - Luật hiện hành"})
      </div>
      <table style={{ width: "100%", fontSize: 12, borderCollapse: "collapse" }}>
        <thead>
          <tr style={{ background: "#f9fafb" }}>
            <th style={{ padding: "6px 8px", textAlign: "left", borderBottom: "2px solid #e5e7eb" }}>Bậc</th>
            <th style={{ padding: "6px 8px", textAlign: "right", borderBottom: "2px solid #e5e7eb" }}>Thu nhập tính thuế</th>
            <th style={{ padding: "6px 8px", textAlign: "center", borderBottom: "2px solid #e5e7eb" }}>Thuế suất</th>
            <th style={{ padding: "6px 8px", textAlign: "right", borderBottom: "2px solid #e5e7eb" }}>Số thuế</th>
          </tr>
        </thead>
        <tbody>
          {brackets.map((b, i) => {
            const d = details.find((x) => x.rate === b.rate && x.min === b.min);
            return (
              <tr key={i} style={{ background: d && d.taxable > 0 ? "#eff6ff" : "white" }}>
                <td style={{ padding: "5px 8px", borderBottom: "1px solid #f3f4f6" }}>
                  {b.max === Infinity
                    ? `Trên ${fmtNum(b.min)}`
                    : `${fmtNum(b.min)} - ${fmtNum(b.max)}`}
                </td>
                <td style={{ padding: "5px 8px", textAlign: "right", borderBottom: "1px solid #f3f4f6", fontFamily: "monospace" }}>
                  {d && d.taxable > 0 ? fmtNum(d.taxable) : "-"}
                </td>
                <td style={{ padding: "5px 8px", textAlign: "center", borderBottom: "1px solid #f3f4f6" }}>
                  {(b.rate * 100).toFixed(0)}%
                </td>
                <td style={{ padding: "5px 8px", textAlign: "right", borderBottom: "1px solid #f3f4f6", fontFamily: "monospace", fontWeight: d && d.tax > 0 ? 600 : 400 }}>
                  {d && d.tax > 0 ? fmtNum(d.tax) : "-"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

// --- TAB: TÍNH THUẾ THÁNG ---
function MonthlyTab() {
  const [mode, setMode] = useState("gross");
  const [salary, setSalary] = useState("30000000");
  const [dependents, setDependents] = useState("0");
  const [year, setYear] = useState("2025");
  const [region, setRegion] = useState("0");
  const [otherDed, setOtherDed] = useState("0");
  const [isResident, setIsResident] = useState(true);

  const result = useMemo(() => {
    const sal = parseFloat(salary) || 0;
    const dep = parseInt(dependents) || 0;
    const oDed = parseFloat(otherDed) || 0;
    const reg = parseInt(region);
    if (mode === "gross") {
      return grossToNet(sal, dep, year, reg, oDed, isResident);
    } else {
      return netToGross(sal, dep, year, reg, oDed, isResident);
    }
  }, [salary, dependents, year, region, otherDed, isResident, mode]);

  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 24 }}>
      <div>
        <div style={{ fontSize: 15, fontWeight: 700, color: "#1e40af", marginBottom: 16 }}>Thông tin đầu vào</div>

        <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          <button
            onClick={() => setMode("gross")}
            style={{
              flex: 1, padding: "8px", borderRadius: 6, border: "none", cursor: "pointer",
              background: mode === "gross" ? "#2563eb" : "#e5e7eb",
              color: mode === "gross" ? "white" : "#374151",
              fontWeight: 600, fontSize: 13,
            }}
          >
            Gross → Net
          </button>
          <button
            onClick={() => setMode("net")}
            style={{
              flex: 1, padding: "8px", borderRadius: 6, border: "none", cursor: "pointer",
              background: mode === "net" ? "#2563eb" : "#e5e7eb",
              color: mode === "net" ? "white" : "#374151",
              fontWeight: 600, fontSize: 13,
            }}
          >
            Net → Gross
          </button>
        </div>

        <InputField
          label={mode === "gross" ? "Lương Gross (VNĐ/tháng)" : "Lương Net mong muốn (VNĐ/tháng)"}
          value={salary}
          onChange={setSalary}
          type="number"
          min="0"
          step="100000"
        />

        <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer", fontSize: 13 }}>
            <input type="radio" checked={isResident} onChange={() => setIsResident(true)} />
            Cá nhân cư trú
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer", fontSize: 13 }}>
            <input type="radio" checked={!isResident} onChange={() => setIsResident(false)} />
            Không cư trú (20%)
          </label>
        </div>

        {isResident && (
          <>
            <SelectField
              label="Biểu thuế áp dụng"
              value={year}
              onChange={setYear}
              options={[
                { value: "2025", label: "2025 - 7 bậc (Luật hiện hành, đến 30/06/2026)" },
                { value: "2026", label: "2026 - 5 bậc (Luật 109/2025, từ 01/07/2026)" },
              ]}
            />
            <InputField
              label="Số người phụ thuộc"
              value={dependents}
              onChange={setDependents}
              type="number"
              min="0"
              max="20"
              hint={`Giảm trừ: ${fmt(DEDUCTIONS[year].dependent)}/người/tháng`}
            />
            <SelectField
              label="Vùng lương tối thiểu"
              value={region}
              onChange={setRegion}
              options={[
                { value: "0", label: `Vùng I - ${fmtNum(REGIONAL_MIN[0])} VNĐ` },
                { value: "1", label: `Vùng II - ${fmtNum(REGIONAL_MIN[1])} VNĐ` },
                { value: "2", label: `Vùng III - ${fmtNum(REGIONAL_MIN[2])} VNĐ` },
                { value: "3", label: `Vùng IV - ${fmtNum(REGIONAL_MIN[3])} VNĐ` },
              ]}
            />
            <InputField
              label="Giảm trừ khác (VNĐ/tháng)"
              value={otherDed}
              onChange={setOtherDed}
              type="number"
              min="0"
              step="100000"
              hint="Từ thiện, quỹ hưu trí tự nguyện..."
            />
          </>
        )}
      </div>

      <div>
        <div style={{ fontSize: 15, fontWeight: 700, color: "#059669", marginBottom: 16 }}>Kết quả tính thuế</div>

        <div style={{ background: "#f0fdf4", borderRadius: 8, padding: 16, marginBottom: 16 }}>
          <ResultRow label="Lương Gross" value={fmt(result.gross)} />
          {isResident && (
            <>
              <ResultRow label="BHXH (8%)" value={`- ${fmt(result.insurance.bhxh)}`} sub />
              <ResultRow label="BHYT (1.5%)" value={`- ${fmt(result.insurance.bhyt)}`} sub />
              <ResultRow label="BHTN (1%)" value={`- ${fmt(result.insurance.bhtn)}`} sub />
              <ResultRow label="Tổng BH người LĐ đóng" value={`- ${fmt(result.insurance.total)}`} />
              <ResultRow label="Thu nhập trước thuế" value={fmt(result.gross - result.insurance.total)} />
              <ResultRow label={`Giảm trừ bản thân`} value={`- ${fmt(result.deductionSelf)}`} sub />
              <ResultRow label={`Giảm trừ ${dependents} NPT`} value={`- ${fmt(result.deductionDep)}`} sub />
              {parseFloat(otherDed) > 0 && (
                <ResultRow label="Giảm trừ khác" value={`- ${fmt(result.otherDeductions)}`} sub />
              )}
            </>
          )}
          <ResultRow label="Thu nhập tính thuế" value={fmt(result.taxableIncome)} />
          <div style={{ height: 8 }} />
          <ResultRow label="THUẾ TNCN PHẢI NỘP" value={fmt(result.tax)} highlight />
          <div style={{ height: 4 }} />
          <div style={{
            display: "flex", justifyContent: "space-between", alignItems: "center",
            padding: "10px 0", borderTop: "2px solid #059669",
          }}>
            <span style={{ fontSize: 15, fontWeight: 700, color: "#059669" }}>LƯƠNG NET THỰC NHẬN</span>
            <span style={{ fontSize: 20, fontWeight: 800, color: "#059669", fontFamily: "monospace" }}>
              {fmt(result.net)}
            </span>
          </div>
        </div>

        {isResident && result.taxDetails.length > 0 && (
          <TaxBracketTable details={result.taxDetails} year={year} />
        )}

        {!isResident && (
          <div style={{ background: "#fef3c7", borderRadius: 8, padding: 12, fontSize: 12, color: "#92400e" }}>
            <strong>Lưu ý:</strong> Cá nhân không cư trú chịu thuế suất cố định 20% trên toàn bộ thu nhập từ tiền lương, tiền công (Điều 21 Luật Thuế TNCN). Không được giảm trừ gia cảnh.
          </div>
        )}

        {isResident && (
          <div style={{ marginTop: 12, background: "#f0f9ff", borderRadius: 8, padding: 12, fontSize: 12, color: "#1e40af" }}>
            <strong>Thuế suất thực tế:</strong>{" "}
            {result.gross > 0 ? ((result.tax / result.gross) * 100).toFixed(2) : "0.00"}% trên tổng Gross
            {result.taxableIncome > 0 && (
              <> | {((result.tax / result.taxableIncome) * 100).toFixed(2)}% trên thu nhập tính thuế</>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// --- TAB: TÍNH THUẾ NĂM ---
function AnnualTab() {
  const [monthlySalary, setMonthlySalary] = useState("30000000");
  const [months, setMonths] = useState("12");
  const [bonus, setBonus] = useState("0");
  const [dependents, setDependents] = useState("0");
  const [year, setYear] = useState("2025");
  const [region, setRegion] = useState("0");
  const [otherDedAnnual, setOtherDedAnnual] = useState("0");

  const result = useMemo(() => {
    const mSal = parseFloat(monthlySalary) || 0;
    const m = parseInt(months) || 12;
    const b = parseFloat(bonus) || 0;
    const dep = parseInt(dependents) || 0;
    const oDed = parseFloat(otherDedAnnual) || 0;
    const reg = parseInt(region);
    const ded = DEDUCTIONS[year] || DEDUCTIONS["2025"];

    // Annual calculation
    const annualGross = mSal * m + b;
    const monthlyInsurance = calcInsurance(mSal, reg);
    const annualInsurance = monthlyInsurance.total * m;
    const annualDeductionSelf = ded.self * m;
    const annualDeductionDep = ded.dependent * dep * m;
    const annualTaxableIncome = Math.max(0, annualGross - annualInsurance - annualDeductionSelf - annualDeductionDep - oDed);

    // Use monthly equivalent for bracket calculation
    const monthlyTaxableEquiv = annualTaxableIncome / m;
    const { tax: monthlyTax, details } = calcProgressiveTax(monthlyTaxableEquiv, year);
    const annualTax = monthlyTax * m;

    // Compare with monthly withholding
    const monthlyResults = [];
    let totalWithheld = 0;
    for (let i = 0; i < m; i++) {
      const mResult = grossToNet(mSal, dep, year, reg, 0, true);
      monthlyResults.push(mResult);
      totalWithheld += mResult.tax;
    }
    // Tax on bonus (no separate deductions, just added to income)
    const bonusTaxable = b > 0 ? b : 0;

    return {
      annualGross,
      annualInsurance,
      annualDeductionSelf,
      annualDeductionDep,
      otherDed: oDed,
      annualTaxableIncome,
      annualTax,
      totalWithheld,
      difference: annualTax - totalWithheld,
      monthlyTaxDetails: details,
      months: m,
    };
  }, [monthlySalary, months, bonus, dependents, year, region, otherDedAnnual]);

  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 24 }}>
      <div>
        <div style={{ fontSize: 15, fontWeight: 700, color: "#1e40af", marginBottom: 16 }}>Thông tin cả năm</div>
        <InputField label="Lương Gross hàng tháng" value={monthlySalary} onChange={setMonthlySalary} type="number" min="0" step="100000" />
        <InputField label="Số tháng làm việc" value={months} onChange={setMonths} type="number" min="1" max="12" />
        <InputField label="Thưởng & thu nhập khác (cả năm)" value={bonus} onChange={setBonus} type="number" min="0" step="100000" />
        <InputField label="Số người phụ thuộc" value={dependents} onChange={setDependents} type="number" min="0" max="20" />
        <SelectField label="Biểu thuế" value={year} onChange={setYear} options={[
          { value: "2025", label: "2025 - 7 bậc" },
          { value: "2026", label: "2026 - 5 bậc" },
        ]} />
        <SelectField label="Vùng" value={region} onChange={setRegion} options={[
          { value: "0", label: "Vùng I" }, { value: "1", label: "Vùng II" },
          { value: "2", label: "Vùng III" }, { value: "3", label: "Vùng IV" },
        ]} />
        <InputField label="Giảm trừ khác (cả năm)" value={otherDedAnnual} onChange={setOtherDedAnnual} type="number" min="0" />
      </div>

      <div>
        <div style={{ fontSize: 15, fontWeight: 700, color: "#059669", marginBottom: 16 }}>Quyết toán thuế năm</div>
        <div style={{ background: "#f0fdf4", borderRadius: 8, padding: 16 }}>
          <ResultRow label="Tổng thu nhập Gross cả năm" value={fmt(result.annualGross)} />
          <ResultRow label="Tổng BH NLĐ đóng cả năm" value={`- ${fmt(result.annualInsurance)}`} />
          <ResultRow label={`Giảm trừ bản thân (${result.months} tháng)`} value={`- ${fmt(result.annualDeductionSelf)}`} sub />
          <ResultRow label={`Giảm trừ NPT (${result.months} tháng)`} value={`- ${fmt(result.annualDeductionDep)}`} sub />
          {result.otherDed > 0 && <ResultRow label="Giảm trừ khác" value={`- ${fmt(result.otherDed)}`} sub />}
          <ResultRow label="Thu nhập tính thuế cả năm" value={fmt(result.annualTaxableIncome)} />
          <div style={{ height: 8 }} />
          <ResultRow label="THUẾ TNCN PHẢI NỘP CẢ NĂM" value={fmt(result.annualTax)} highlight />
          <div style={{ height: 8 }} />
          <ResultRow label="Thuế đã khấu trừ hàng tháng" value={fmt(result.totalWithheld)} />
          <div style={{
            display: "flex", justifyContent: "space-between", alignItems: "center",
            padding: "10px 0", borderTop: "2px solid #7c3aed",
          }}>
            <span style={{ fontSize: 14, fontWeight: 700, color: result.difference > 0 ? "#dc2626" : "#059669" }}>
              {result.difference > 0 ? "CẦN NỘP THÊM" : result.difference < 0 ? "ĐƯỢC HOÀN THUẾ" : "KHÔNG PHÁT SINH"}
            </span>
            <span style={{
              fontSize: 18, fontWeight: 800, fontFamily: "monospace",
              color: result.difference > 0 ? "#dc2626" : "#059669",
            }}>
              {fmt(Math.abs(result.difference))}
            </span>
          </div>
        </div>

        <div style={{ marginTop: 12, background: "#faf5ff", borderRadius: 8, padding: 12, fontSize: 12, color: "#6b21a8" }}>
          <strong>Lưu ý:</strong> Kết quả quyết toán có thể khác do: thưởng tháng 13 chịu thuế riêng, thu nhập không đều giữa các tháng, các khoản miễn thuế chưa tính vào.
        </div>
      </div>
    </div>
  );
}

// --- TAB: BẢNG LƯƠNG NHIỀU NV ---
function PayrollTab() {
  const [year, setYear] = useState("2025");
  const [region, setRegion] = useState("0");
  const [employees, setEmployees] = useState([
    { id: 1, name: "Nguyễn Văn A", gross: 25000000, dependents: 1 },
    { id: 2, name: "Trần Thị B", gross: 35000000, dependents: 2 },
    { id: 3, name: "Lê Văn C", gross: 50000000, dependents: 0 },
  ]);
  const [nextId, setNextId] = useState(4);

  const addEmployee = () => {
    setEmployees([...employees, { id: nextId, name: "", gross: 0, dependents: 0 }]);
    setNextId(nextId + 1);
  };

  const removeEmployee = (id) => {
    setEmployees(employees.filter((e) => e.id !== id));
  };

  const updateEmployee = (id, field, value) => {
    setEmployees(employees.map((e) => (e.id === id ? { ...e, [field]: value } : e)));
  };

  const results = useMemo(() => {
    return employees.map((emp) => {
      const r = grossToNet(emp.gross, emp.dependents, year, parseInt(region), 0, true);
      return { ...emp, ...r };
    });
  }, [employees, year, region]);

  const totals = useMemo(() => {
    return results.reduce(
      (acc, r) => ({
        gross: acc.gross + r.gross,
        insurance: acc.insurance + r.insurance.total,
        empInsurance: acc.empInsurance + r.insurance.empTotal,
        tax: acc.tax + r.tax,
        net: acc.net + r.net,
      }),
      { gross: 0, insurance: 0, empInsurance: 0, tax: 0, net: 0 }
    );
  }, [results]);

  return (
    <div>
      <div style={{ display: "flex", gap: 16, marginBottom: 16, alignItems: "center" }}>
        <SelectField label="Biểu thuế" value={year} onChange={setYear} options={[
          { value: "2025", label: "2025 - 7 bậc" }, { value: "2026", label: "2026 - 5 bậc" },
        ]} />
        <SelectField label="Vùng" value={region} onChange={setRegion} options={[
          { value: "0", label: "Vùng I" }, { value: "1", label: "Vùng II" },
          { value: "2", label: "Vùng III" }, { value: "3", label: "Vùng IV" },
        ]} />
        <button
          onClick={addEmployee}
          style={{
            marginTop: 16, padding: "8px 16px", background: "#2563eb", color: "white",
            border: "none", borderRadius: 6, cursor: "pointer", fontWeight: 600, fontSize: 13, whiteSpace: "nowrap",
          }}
        >
          + Thêm NV
        </button>
      </div>

      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", fontSize: 12, borderCollapse: "collapse", minWidth: 900 }}>
          <thead>
            <tr style={{ background: "#1e40af", color: "white" }}>
              <th style={{ padding: "8px 6px", textAlign: "center", width: 40 }}>#</th>
              <th style={{ padding: "8px 6px", textAlign: "left", minWidth: 140 }}>Họ tên</th>
              <th style={{ padding: "8px 6px", textAlign: "right" }}>Lương Gross</th>
              <th style={{ padding: "8px 6px", textAlign: "center", width: 50 }}>NPT</th>
              <th style={{ padding: "8px 6px", textAlign: "right" }}>BH NLĐ</th>
              <th style={{ padding: "8px 6px", textAlign: "right" }}>BH DN</th>
              <th style={{ padding: "8px 6px", textAlign: "right" }}>TN tính thuế</th>
              <th style={{ padding: "8px 6px", textAlign: "right" }}>Thuế TNCN</th>
              <th style={{ padding: "8px 6px", textAlign: "right", background: "#059669" }}>Lương Net</th>
              <th style={{ padding: "8px 6px", textAlign: "center", width: 36 }}></th>
            </tr>
          </thead>
          <tbody>
            {results.map((emp, idx) => (
              <tr key={emp.id} style={{ background: idx % 2 === 0 ? "white" : "#f9fafb" }}>
                <td style={{ padding: "6px", textAlign: "center", borderBottom: "1px solid #e5e7eb" }}>{idx + 1}</td>
                <td style={{ padding: "6px", borderBottom: "1px solid #e5e7eb" }}>
                  <input
                    value={emp.name}
                    onChange={(e) => updateEmployee(emp.id, "name", e.target.value)}
                    style={{ width: "100%", border: "1px solid #e5e7eb", borderRadius: 4, padding: "4px 6px", fontSize: 12 }}
                    placeholder="Nhập tên..."
                  />
                </td>
                <td style={{ padding: "6px", borderBottom: "1px solid #e5e7eb" }}>
                  <input
                    type="number"
                    value={emp.gross}
                    onChange={(e) => updateEmployee(emp.id, "gross", parseFloat(e.target.value) || 0)}
                    style={{ width: 110, border: "1px solid #e5e7eb", borderRadius: 4, padding: "4px 6px", fontSize: 12, textAlign: "right" }}
                  />
                </td>
                <td style={{ padding: "6px", textAlign: "center", borderBottom: "1px solid #e5e7eb" }}>
                  <input
                    type="number"
                    value={emp.dependents}
                    onChange={(e) => updateEmployee(emp.id, "dependents", parseInt(e.target.value) || 0)}
                    min="0" max="20"
                    style={{ width: 40, border: "1px solid #e5e7eb", borderRadius: 4, padding: "4px", fontSize: 12, textAlign: "center" }}
                  />
                </td>
                <td style={{ padding: "6px", textAlign: "right", borderBottom: "1px solid #e5e7eb", fontFamily: "monospace", color: "#dc2626" }}>
                  {fmtNum(emp.insurance.total)}
                </td>
                <td style={{ padding: "6px", textAlign: "right", borderBottom: "1px solid #e5e7eb", fontFamily: "monospace", color: "#9333ea" }}>
                  {fmtNum(emp.insurance.empTotal)}
                </td>
                <td style={{ padding: "6px", textAlign: "right", borderBottom: "1px solid #e5e7eb", fontFamily: "monospace" }}>
                  {fmtNum(emp.taxableIncome)}
                </td>
                <td style={{ padding: "6px", textAlign: "right", borderBottom: "1px solid #e5e7eb", fontFamily: "monospace", color: "#dc2626", fontWeight: 600 }}>
                  {fmtNum(emp.tax)}
                </td>
                <td style={{ padding: "6px", textAlign: "right", borderBottom: "1px solid #e5e7eb", fontFamily: "monospace", color: "#059669", fontWeight: 700 }}>
                  {fmtNum(emp.net)}
                </td>
                <td style={{ padding: "6px", textAlign: "center", borderBottom: "1px solid #e5e7eb" }}>
                  <button
                    onClick={() => removeEmployee(emp.id)}
                    style={{ background: "none", border: "none", color: "#ef4444", cursor: "pointer", fontSize: 16, fontWeight: 700 }}
                  >
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr style={{ background: "#fef3c7", fontWeight: 700 }}>
              <td colSpan={2} style={{ padding: "8px 6px", borderTop: "2px solid #d97706" }}>TỔNG CỘNG ({employees.length} NV)</td>
              <td style={{ padding: "8px 6px", textAlign: "right", borderTop: "2px solid #d97706", fontFamily: "monospace" }}>{fmtNum(totals.gross)}</td>
              <td style={{ borderTop: "2px solid #d97706" }}></td>
              <td style={{ padding: "8px 6px", textAlign: "right", borderTop: "2px solid #d97706", fontFamily: "monospace", color: "#dc2626" }}>{fmtNum(totals.insurance)}</td>
              <td style={{ padding: "8px 6px", textAlign: "right", borderTop: "2px solid #d97706", fontFamily: "monospace", color: "#9333ea" }}>{fmtNum(totals.empInsurance)}</td>
              <td style={{ borderTop: "2px solid #d97706" }}></td>
              <td style={{ padding: "8px 6px", textAlign: "right", borderTop: "2px solid #d97706", fontFamily: "monospace", color: "#dc2626" }}>{fmtNum(totals.tax)}</td>
              <td style={{ padding: "8px 6px", textAlign: "right", borderTop: "2px solid #d97706", fontFamily: "monospace", color: "#059669" }}>{fmtNum(totals.net)}</td>
              <td style={{ borderTop: "2px solid #d97706" }}></td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div style={{ marginTop: 16, display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
        <div style={{ background: "#eff6ff", borderRadius: 8, padding: 12, textAlign: "center" }}>
          <div style={{ fontSize: 11, color: "#6b7280" }}>Tổng chi phí DN (Gross + BH DN)</div>
          <div style={{ fontSize: 16, fontWeight: 700, color: "#1e40af", fontFamily: "monospace" }}>
            {fmt(totals.gross + totals.empInsurance)}
          </div>
        </div>
        <div style={{ background: "#fef2f2", borderRadius: 8, padding: 12, textAlign: "center" }}>
          <div style={{ fontSize: 11, color: "#6b7280" }}>Tổng thuế TNCN khấu trừ</div>
          <div style={{ fontSize: 16, fontWeight: 700, color: "#dc2626", fontFamily: "monospace" }}>{fmt(totals.tax)}</div>
        </div>
        <div style={{ background: "#f0fdf4", borderRadius: 8, padding: 12, textAlign: "center" }}>
          <div style={{ fontSize: 11, color: "#6b7280" }}>Tổng Net thực nhận</div>
          <div style={{ fontSize: 16, fontWeight: 700, color: "#059669", fontFamily: "monospace" }}>{fmt(totals.net)}</div>
        </div>
      </div>
    </div>
  );
}

// --- TAB: BIỂU THUẾ THAM KHẢO ---
function ReferenceTab() {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 24 }}>
      <div>
        <div style={{ fontSize: 15, fontWeight: 700, color: "#1e40af", marginBottom: 12 }}>
          Biểu thuế 2025 (7 bậc) — Luật hiện hành
        </div>
        <table style={{ width: "100%", fontSize: 12, borderCollapse: "collapse" }}>
          <thead>
            <tr style={{ background: "#1e40af", color: "white" }}>
              <th style={{ padding: "6px 8px", textAlign: "center" }}>Bậc</th>
              <th style={{ padding: "6px 8px", textAlign: "left" }}>Thu nhập tính thuế/tháng</th>
              <th style={{ padding: "6px 8px", textAlign: "center" }}>Thuế suất</th>
            </tr>
          </thead>
          <tbody>
            {TAX_BRACKETS_2025.map((b, i) => (
              <tr key={i} style={{ background: i % 2 === 0 ? "white" : "#f9fafb" }}>
                <td style={{ padding: "6px 8px", textAlign: "center", borderBottom: "1px solid #e5e7eb" }}>{i + 1}</td>
                <td style={{ padding: "6px 8px", borderBottom: "1px solid #e5e7eb" }}>
                  {b.max === Infinity ? `Trên ${fmtNum(b.min)}` : `${fmtNum(b.min)} - ${fmtNum(b.max)}`}
                </td>
                <td style={{ padding: "6px 8px", textAlign: "center", borderBottom: "1px solid #e5e7eb", fontWeight: 600, color: "#dc2626" }}>
                  {(b.rate * 100).toFixed(0)}%
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ marginTop: 8, fontSize: 11, color: "#6b7280" }}>
          Giảm trừ: Bản thân {fmt(11000000)}/tháng | NPT {fmt(4400000)}/người/tháng
        </div>
      </div>

      <div>
        <div style={{ fontSize: 15, fontWeight: 700, color: "#7c3aed", marginBottom: 12 }}>
          Biểu thuế 2026 (5 bậc) — Luật 109/2025/QH15
        </div>
        <table style={{ width: "100%", fontSize: 12, borderCollapse: "collapse" }}>
          <thead>
            <tr style={{ background: "#7c3aed", color: "white" }}>
              <th style={{ padding: "6px 8px", textAlign: "center" }}>Bậc</th>
              <th style={{ padding: "6px 8px", textAlign: "left" }}>Thu nhập tính thuế/tháng</th>
              <th style={{ padding: "6px 8px", textAlign: "center" }}>Thuế suất</th>
            </tr>
          </thead>
          <tbody>
            {TAX_BRACKETS_2026.map((b, i) => (
              <tr key={i} style={{ background: i % 2 === 0 ? "white" : "#faf5ff" }}>
                <td style={{ padding: "6px 8px", textAlign: "center", borderBottom: "1px solid #e5e7eb" }}>{i + 1}</td>
                <td style={{ padding: "6px 8px", borderBottom: "1px solid #e5e7eb" }}>
                  {b.max === Infinity ? `Trên ${fmtNum(b.min)}` : `${fmtNum(b.min)} - ${fmtNum(b.max)}`}
                </td>
                <td style={{ padding: "6px 8px", textAlign: "center", borderBottom: "1px solid #e5e7eb", fontWeight: 600, color: "#7c3aed" }}>
                  {(b.rate * 100).toFixed(0)}%
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ marginTop: 8, fontSize: 11, color: "#6b7280" }}>
          Giảm trừ: Bản thân {fmt(15500000)}/tháng | NPT {fmt(6200000)}/người/tháng
        </div>
        <div style={{ marginTop: 4, fontSize: 11, color: "#7c3aed", fontStyle: "italic" }}>
          * Hiệu lực từ 01/07/2026. Giảm trừ gia cảnh mới áp dụng từ kỳ tính thuế năm 2026.
        </div>
      </div>

      <div style={{ gridColumn: "1 / -1" }}>
        <div style={{ fontSize: 15, fontWeight: 700, color: "#059669", marginBottom: 12 }}>
          Tỷ lệ đóng BHXH, BHYT, BHTN
        </div>
        <table style={{ width: "100%", fontSize: 12, borderCollapse: "collapse" }}>
          <thead>
            <tr style={{ background: "#059669", color: "white" }}>
              <th style={{ padding: "6px 8px", textAlign: "left" }}>Loại bảo hiểm</th>
              <th style={{ padding: "6px 8px", textAlign: "center" }}>Người LĐ đóng</th>
              <th style={{ padding: "6px 8px", textAlign: "center" }}>DN đóng</th>
              <th style={{ padding: "6px 8px", textAlign: "center" }}>Tổng</th>
              <th style={{ padding: "6px 8px", textAlign: "left" }}>Trần đóng</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style={{ padding: "6px 8px", borderBottom: "1px solid #e5e7eb" }}>BHXH (Hưu trí + Tử tuất)</td>
              <td style={{ padding: "6px 8px", textAlign: "center", borderBottom: "1px solid #e5e7eb" }}>8%</td>
              <td style={{ padding: "6px 8px", textAlign: "center", borderBottom: "1px solid #e5e7eb" }}>14%</td>
              <td style={{ padding: "6px 8px", textAlign: "center", borderBottom: "1px solid #e5e7eb", fontWeight: 600 }}>22%</td>
              <td style={{ padding: "6px 8px", borderBottom: "1px solid #e5e7eb" }}>20 × Lương cơ sở = {fmt(MAX_BHXH_BHYT)}</td>
            </tr>
            <tr style={{ background: "#f9fafb" }}>
              <td style={{ padding: "6px 8px", borderBottom: "1px solid #e5e7eb" }}>BHXH (Ốm đau + Thai sản)</td>
              <td style={{ padding: "6px 8px", textAlign: "center", borderBottom: "1px solid #e5e7eb" }}>-</td>
              <td style={{ padding: "6px 8px", textAlign: "center", borderBottom: "1px solid #e5e7eb" }}>3%</td>
              <td style={{ padding: "6px 8px", textAlign: "center", borderBottom: "1px solid #e5e7eb", fontWeight: 600 }}>3%</td>
              <td style={{ padding: "6px 8px", borderBottom: "1px solid #e5e7eb" }}>20 × Lương cơ sở = {fmt(MAX_BHXH_BHYT)}</td>
            </tr>
            <tr>
              <td style={{ padding: "6px 8px", borderBottom: "1px solid #e5e7eb" }}>BH TNLĐ-BNN</td>
              <td style={{ padding: "6px 8px", textAlign: "center", borderBottom: "1px solid #e5e7eb" }}>-</td>
              <td style={{ padding: "6px 8px", textAlign: "center", borderBottom: "1px solid #e5e7eb" }}>0.5%</td>
              <td style={{ padding: "6px 8px", textAlign: "center", borderBottom: "1px solid #e5e7eb", fontWeight: 600 }}>0.5%</td>
              <td style={{ padding: "6px 8px", borderBottom: "1px solid #e5e7eb" }}>20 × Lương cơ sở = {fmt(MAX_BHXH_BHYT)}</td>
            </tr>
            <tr style={{ background: "#f9fafb" }}>
              <td style={{ padding: "6px 8px", borderBottom: "1px solid #e5e7eb" }}>BHYT</td>
              <td style={{ padding: "6px 8px", textAlign: "center", borderBottom: "1px solid #e5e7eb" }}>1.5%</td>
              <td style={{ padding: "6px 8px", textAlign: "center", borderBottom: "1px solid #e5e7eb" }}>3%</td>
              <td style={{ padding: "6px 8px", textAlign: "center", borderBottom: "1px solid #e5e7eb", fontWeight: 600 }}>4.5%</td>
              <td style={{ padding: "6px 8px", borderBottom: "1px solid #e5e7eb" }}>20 × Lương cơ sở = {fmt(MAX_BHXH_BHYT)}</td>
            </tr>
            <tr>
              <td style={{ padding: "6px 8px", borderBottom: "1px solid #e5e7eb" }}>BHTN</td>
              <td style={{ padding: "6px 8px", textAlign: "center", borderBottom: "1px solid #e5e7eb" }}>1%</td>
              <td style={{ padding: "6px 8px", textAlign: "center", borderBottom: "1px solid #e5e7eb" }}>1%</td>
              <td style={{ padding: "6px 8px", textAlign: "center", borderBottom: "1px solid #e5e7eb", fontWeight: 600 }}>2%</td>
              <td style={{ padding: "6px 8px", borderBottom: "1px solid #e5e7eb" }}>20 × Lương tối thiểu vùng</td>
            </tr>
            <tr style={{ background: "#dcfce7", fontWeight: 700 }}>
              <td style={{ padding: "8px" }}>TỔNG CỘNG</td>
              <td style={{ padding: "8px", textAlign: "center" }}>10.5%</td>
              <td style={{ padding: "8px", textAlign: "center" }}>21.5%</td>
              <td style={{ padding: "8px", textAlign: "center" }}>32%</td>
              <td style={{ padding: "8px" }}></td>
            </tr>
          </tbody>
        </table>
        <div style={{ marginTop: 8, fontSize: 11, color: "#6b7280" }}>
          Lương cơ sở hiện tại: {fmt(BASE_SALARY)}/tháng (từ 01/07/2024).
          Lương tối thiểu vùng: Vùng I {fmt(REGIONAL_MIN[0])}, Vùng II {fmt(REGIONAL_MIN[1])}, Vùng III {fmt(REGIONAL_MIN[2])}, Vùng IV {fmt(REGIONAL_MIN[3])}.
        </div>
      </div>

      <div style={{ gridColumn: "1 / -1", background: "#fffbeb", borderRadius: 8, padding: 16 }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: "#92400e", marginBottom: 8 }}>Căn cứ pháp lý</div>
        <div style={{ fontSize: 12, color: "#78350f", lineHeight: 1.8 }}>
          • Luật Thuế TNCN số 04/2007/QH12, sửa đổi bổ sung bởi Luật số 26/2012/QH13
          <br />• Luật Thuế TNCN sửa đổi số 109/2025/QH15 (hiệu lực 01/07/2026)
          <br />• Nghị quyết 954/2020/UBTVQH14 về mức giảm trừ gia cảnh
          <br />• Thông tư 111/2013/TT-BTC hướng dẫn thi hành Luật Thuế TNCN
          <br />• Luật BHXH số 58/2014/QH13 | Luật Việc làm số 38/2013/QH13 | Luật BHYT sửa đổi
          <br />• Nghị định 115/2015/NĐ-CP, Nghị định 58/2020/NĐ-CP (tỷ lệ đóng BH)
        </div>
      </div>
    </div>
  );
}

// --- MAIN APP ---
export default function TinhThueTNCN() {
  const [activeTab, setActiveTab] = useState("monthly");

  const tabs = [
    { key: "monthly", label: "Tính thuế tháng", icon: "📋" },
    { key: "annual", label: "Quyết toán năm", icon: "📊" },
    { key: "payroll", label: "Bảng lương", icon: "👥" },
    { key: "reference", label: "Biểu thuế & BH", icon: "📖" },
  ];

  return (
    <div style={{ maxWidth: 1100, margin: "0 auto", padding: 20, fontFamily: "'Segoe UI', -apple-system, sans-serif" }}>
      <div style={{ textAlign: "center", marginBottom: 24 }}>
        <h1 style={{ fontSize: 24, fontWeight: 800, color: "#1e3a5f", margin: 0 }}>
          CÔNG CỤ TÍNH THUẾ THU NHẬP CÁ NHÂN
        </h1>
        <div style={{ fontSize: 13, color: "#6b7280", marginTop: 4 }}>
          Theo quy định pháp luật Việt Nam — Hỗ trợ biểu thuế 2025 (7 bậc) và 2026 (5 bậc)
        </div>
      </div>

      <div style={{ display: "flex", gap: 4, marginBottom: 20, background: "#f3f4f6", borderRadius: 10, padding: 4 }}>
        {tabs.map((tab) => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key)}
            style={{
              flex: 1,
              padding: "10px 8px",
              border: "none",
              borderRadius: 8,
              cursor: "pointer",
              fontSize: 13,
              fontWeight: 600,
              transition: "all 0.2s",
              background: activeTab === tab.key ? "white" : "transparent",
              color: activeTab === tab.key ? "#1e40af" : "#6b7280",
              boxShadow: activeTab === tab.key ? "0 1px 3px rgba(0,0,0,0.1)" : "none",
            }}
          >
            {tab.icon} {tab.label}
          </button>
        ))}
      </div>

      <div style={{ background: "white", borderRadius: 12, padding: 24, boxShadow: "0 1px 3px rgba(0,0,0,0.08)", border: "1px solid #e5e7eb" }}>
        {activeTab === "monthly" && <MonthlyTab />}
        {activeTab === "annual" && <AnnualTab />}
        {activeTab === "payroll" && <PayrollTab />}
        {activeTab === "reference" && <ReferenceTab />}
      </div>

      <div style={{ textAlign: "center", marginTop: 16, fontSize: 11, color: "#9ca3af" }}>
        Công cụ mang tính chất tham khảo. Vui lòng đối chiếu với cơ quan thuế để có kết quả chính xác nhất.
        <br />Cập nhật theo Luật 109/2025/QH15 và các văn bản hướng dẫn hiện hành.
      </div>
    </div>
  );
}
