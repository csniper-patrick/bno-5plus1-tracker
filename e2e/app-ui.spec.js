import fs from 'node:fs'
import JSZip from 'jszip'
import { test, expect } from '@playwright/test'

test.describe('BNO 5+1 Tracker UI E2E Test Suite', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      try {
        Object.defineProperty(navigator, 'language', {
          get: () => 'en-US',
          configurable: true,
        })
        Object.defineProperty(navigator, 'languages', {
          get: () => ['en-US', 'en'],
          configurable: true,
        })
        window.localStorage.setItem('bno_tracker_locale', 'en')
      } catch (e) {}
    })
  })

  const ensureDrawerOpen = async (page) => {
    const navDrawer = page.locator('.v-navigation-drawer')
    await navDrawer.waitFor({ state: 'attached' })
    await page.waitForLoadState('networkidle')
    await page.waitForFunction(() => {
      const appEl = document.querySelector('#app')
      const drawer = document.querySelector('.v-navigation-drawer')
      if (!appEl?._vnode || !drawer) return false
      const isLgOrUp = window.matchMedia('(min-width: 1145px)').matches
      return isLgOrUp
        ? !drawer.classList.contains('v-navigation-drawer--temporary')
        : drawer.classList.contains('v-navigation-drawer--temporary')
    })
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(resolve))
        }),
    )
    const isActive = await navDrawer.evaluate((el) =>
      el.classList.contains('v-navigation-drawer--active'),
    )
    if (!isActive) {
      await page.locator('header button:has(.mdi-menu)').first().click()
    }
    await expect(navDrawer).toHaveClass(/v-navigation-drawer--active/)
  }

  test('1. App Shell, Navigation & Drawer Links', async ({ page }) => {
    await page.goto('/')

    // Verify title bar & header title
    await expect(page).toHaveTitle(/BNO 5\+1 Tracker/)
    await expect(page.locator('header')).toContainText('BNO 5+1 Tracker')

    // Open right side navigation drawer (or verify already docked open on lg+)
    await ensureDrawerOpen(page)

    // Verify drawer contents and items
    const navDrawer = page.locator('.v-navigation-drawer')
    await expect(navDrawer).toBeVisible()
    await expect(navDrawer).toContainText('Absence')
    await expect(navDrawer).toContainText('Document')
    await expect(navDrawer).toContainText('Reference')
    await expect(navDrawer).toContainText('User Guide')

    // Click User Guide link in drawer
    const userGuideLink = navDrawer.locator('a[href*="instruction"]')
    await expect(userGuideLink).toBeVisible()
    await userGuideLink.click()
    await expect(page).toHaveURL(/.*instruction/)
    await expect(page.locator('h1')).toContainText('User Guide & Operation Manual')
  })

  test('2. Key Visa Dates Setup & Computation', async ({ page }) => {
    await page.goto('/')
    await page.waitForLoadState('networkidle')

    // Open Key Dates modal
    const setDatesBtn = page
      .locator(
        'button:has-text("Set Key Dates"), button:has-text("Edit Key Dates"), button:has-text("Set Up Key Dates")',
      )
      .first()
    await expect(setDatesBtn).toBeVisible()
    await setDatesBtn.click()

    // Fill Visa Start (nth(0)) and UK Arrival (nth(2)), NOT Visa Expiry (nth(1))
    const dialog = page.locator('.v-dialog')
    await expect(dialog).toBeVisible()
    const dialogInputs = dialog.locator('input[type="date"]')
    await expect(dialogInputs).toHaveCount(4)
    await dialogInputs.nth(0).fill('2021-06-01')
    await dialogInputs.nth(2).fill('2021-06-15')

    // Save key dates
    await dialog.locator('button:has-text("Save Dates")').first().click()
    await expect(dialog).toBeHidden()

    // Verify Visa Overview, default 5-year expiry, auto-created UK Arrival row, and rule cards
    const main = page.locator('.v-main')
    await expect(main).toContainText('BNO Visa Overview')
    await expect(main).toContainText('2026-06-01')
    await expect(main).toContainText('ILR / Settlement')
    await expect(main).toContainText('British Citizenship')
    await expect(main).toContainText('UK Arrival')
    await expect(main).toContainText('Managed')
    await expect(main).toContainText('14 day(s)')
  })

  test('3. Absence Record Creation & Management', async ({ page }) => {
    await page.goto('/')
    await page.waitForLoadState('networkidle')

    // Helper to read persisted bno_absences array from IndexedDB
    const getPersistedAbsences = async () =>
      page.evaluate(
        () =>
          new Promise((resolve) => {
            const req = window.indexedDB.open('bno_5plus1_tracker_db')
            req.onerror = () => resolve(null)
            req.onsuccess = () => {
              const db = req.result
              if (!db.objectStoreNames.contains('app_state')) {
                db.close()
                return resolve(null)
              }
              const tx = db.transaction('app_state', 'readonly')
              const getReq = tx.objectStore('app_state').get('bno_absences')
              getReq.onerror = () => {
                db.close()
                resolve(null)
              }
              getReq.onsuccess = () => {
                const value = getReq.result ? getReq.result.value : null
                db.close()
                resolve(Array.isArray(value) ? value : null)
              }
            }
          }),
      )

    // Locate Add Absence inputs inside .v-main and fail loudly if missing
    const dateInputs = page.locator('.v-main input[type="date"]')
    const textInputs = page.locator('.v-main input[type="text"]')
    await expect(dateInputs.nth(1)).toBeVisible()
    await expect(textInputs.first()).toBeVisible()

    await dateInputs.nth(0).fill('2022-07-01')
    await textInputs.nth(0).fill('Hong Kong - Summer Family Visit')
    await dateInputs.nth(1).fill('2022-07-20')

    const addBtn = page.locator('button:has-text("Add Absence Record")').first()
    await addBtn.click()

    // Verify trip is logged in the absence table and persisted to IndexedDB
    await expect(page.locator('.v-main')).toContainText('Hong Kong - Summer Family Visit')
    await expect
      .poll(async () => {
        const rows = await getPersistedAbsences()
        return (
          Array.isArray(rows) &&
          rows.some((r) => (r.dest || '').includes('Hong Kong - Summer Family Visit'))
        )
      })
      .toBe(true)

    // Verify Shared With column is hidden when only 1 profile exists
    const fullViewBtn = page
      .locator('button[value="full"], button:has-text("Full"), button:has-text("完整")')
      .first()
    await expect(fullViewBtn).toBeVisible()
    await fullViewBtn.click()
    await expect(page.locator('th:has-text("Shared With"), th:has-text("同行成員")')).toHaveCount(0)

    // Open row actions menu and delete the absence record
    const rowActionsBtn = page
      .locator('tbody tr:has-text("Hong Kong - Summer Family Visit") button[title="Actions menu"]')
      .first()
    await rowActionsBtn.click()

    const deleteMenuItem = page
      .locator('.v-overlay:visible .v-list-item:has-text("Delete Absence Record?")')
      .first()
    await expect(deleteMenuItem).toBeVisible()
    await deleteMenuItem.click()

    // Confirm deletion in dialog
    const deleteDialog = page.locator('.v-dialog')
    await expect(deleteDialog).toBeVisible()
    await expect(deleteDialog).toContainText('Hong Kong - Summer Family Visit')
    await deleteDialog.locator('button:has-text("Delete")').first().click()

    // Verify dialog closes, record is removed from table, and deletion is persisted in IndexedDB
    await expect(deleteDialog).toBeHidden()
    await expect(page.locator('.v-main')).not.toContainText('Hong Kong - Summer Family Visit')
    await expect
      .poll(async () => {
        const rows = await getPersistedAbsences()
        return (
          Array.isArray(rows) &&
          !rows.some((r) => (r.dest || '').includes('Hong Kong - Summer Family Visit'))
        )
      })
      .toBe(true)

    // Reload page and confirm deletion persisted in IndexedDB
    await page.reload()
    await page.waitForLoadState('networkidle')
    await expect(page.locator('.v-main')).not.toContainText('Hong Kong - Summer Family Visit')
  })

  test('4. Document Checklist & Qualifications View', async ({ page }) => {
    await page.goto('/documents')

    // Check main title & sections
    await expect(page.locator('.v-main')).toContainText('Document & Qualification Tracker')
    await expect(page.locator('.v-main')).toContainText('Life in the UK Test')
    await expect(page.locator('.v-main')).toContainText('English Language Requirement')
    await expect(page.locator('.v-main')).toContainText('Continuous Residence Checklist')
  })

  test('4b. Add Address Modal & Housing Status Dropdown Verification', async ({ page }) => {
    await page.goto('/documents')
    await page.waitForLoadState('networkidle')

    // Click "+ Add Address" button
    const addAddressBtn = page.locator('button:has-text("Add Address")').first()
    await expect(addAddressBtn).toBeVisible()
    await addAddressBtn.click()
    await page.waitForTimeout(400)

    // Verify Address Form Dialog appears
    const dialog = page.locator('.v-dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('.v-card-title')).toContainText('Add Address')

    // Verify Housing Status field is present and displays translated text (not raw placeholder)
    const housingSelect = dialog.locator('.v-select').filter({ hasText: /Housing Status/i })
    await expect(housingSelect).toBeVisible()

    // Check that neither the select nor dialog contains raw translation keys like document.housing_
    await expect(dialog).not.toContainText('document.housing_rented')
    await expect(dialog).not.toContainText('document.housing_owned')

    // The default selection should be "Rented (Private / Social)"
    await expect(housingSelect).toContainText('Rented (Private / Social)')

    // Click on the Housing Status select to open options menu
    await housingSelect.click()
    await page.waitForTimeout(300)

    // Verify overlay / menu options are visible and localized
    const menuOverlay = page.locator('.v-overlay:visible .v-list')
    await expect(menuOverlay).toBeVisible()
    await expect(menuOverlay).toContainText('Rented (Private / Social)')
    await expect(menuOverlay).toContainText('Owned / Mortgage')
    await expect(menuOverlay).toContainText('Living with Family / Friends')
    await expect(menuOverlay).toContainText('Other (Student Accommodation / Temporary)')

    // Select "Owned / Mortgage"
    const ownedOption = menuOverlay.locator('.v-list-item:has-text("Owned / Mortgage")').first()
    await ownedOption.click()
    await page.waitForTimeout(300)

    // Verify select value updated
    await expect(housingSelect).toContainText('Owned / Mortgage')

    // Fill in required addressLine1 and startDate
    const addressInput = dialog.locator('input[placeholder*="10 Downing Street"]')
    await addressInput.fill('221B Baker Street')

    const startDateInput = dialog.locator('input[type="date"]').first()
    await startDateInput.fill('2022-01-01')

    // Save Address
    const saveBtn = dialog.locator('button:has-text("Save")').first()
    await saveBtn.click()
    await page.waitForTimeout(500)

    // Verify address record added to the table
    await expect(page.locator('.v-main')).toContainText('221B Baker Street')
  })

  test('5. Reference Guidance View & Search Filter', async ({ page }) => {
    await page.goto('/reference')
    await page.waitForLoadState('networkidle')

    // Verify reference title & initial resource count
    const main = page.locator('.v-main')
    await expect(main).toContainText('Reference & Guidance Resources')
    const initialMatch = (await main.innerText()).match(/Showing (\d+) of (\d+) resources/)
    expect(initialMatch).not.toBeNull()
    const totalCount = Number(initialMatch[2])
    expect(Number(initialMatch[1])).toBe(totalCount)

    // Test search filter input using Vuetify accessible label
    const searchInput = page.getByLabel(/Search links & topics/i).first()
    await expect(searchInput).toBeVisible()
    await searchInput.fill('GOV.UK')
    await expect(main).toContainText(new RegExp(`Showing [1-9]\\d* of ${totalCount} resources`))
    const filteredMatch = (await main.innerText()).match(
      new RegExp(`Showing (\\d+) of ${totalCount} resources`),
    )
    expect(Number(filteredMatch[1])).toBeGreaterThan(0)
    expect(Number(filteredMatch[1])).toBeLessThan(totalCount)

    // Reset via empty search and test Source Type & Category chips
    await searchInput.fill('__no_matching_resource_xyz__')
    await expect(main).toContainText('Showing 0 of')
    const resetBtn = main.locator('button:has-text("Reset")').first()
    await expect(resetBtn).toBeVisible()
    await resetBtn.click()
    await expect(searchInput).toHaveValue('')

    // Filter by 3rd Party Source and verify NGO social links render
    await main.locator('.v-chip:has-text("3rd Party Source")').first().click()
    await expect(main).toContainText(/Showing [1-9]\d* of/)
    await expect(
      main.locator('a[aria-label="Facebook"], a[title="Facebook"]').first(),
    ).toBeVisible()

    // Test Copy Link action
    await main.locator('button:has-text("Copy Link")').first().click()
    await expect(page.locator('.v-snackbar')).toBeVisible()
  })

  test('6. User Guide View & Viewport Mode Switcher', async ({ page }) => {
    await page.goto('/instruction')
    await page.waitForLoadState('networkidle')

    // Check header banner
    await expect(page.locator('h1')).toContainText('User Guide & Operation Manual')

    // Check screenshot mode control buttons update active state & image src prefixes
    const modeToggle = page.locator('.v-btn-toggle').first()
    await expect(modeToggle).toBeVisible()

    const firstImg = page.locator('.v-main .v-img img').first()
    const deskBtn = modeToggle.locator('button[value="desktop"]')
    const mobBtn = modeToggle.locator('button[value="mobile"]')

    await deskBtn.click()
    await expect(deskBtn).toHaveClass(/v-btn--active/)
    await page.locator('.v-main .v-img').first().scrollIntoViewIfNeeded()
    await expect(firstImg).toHaveAttribute('src', /\/instructions\/(?!narrow_)/)

    await mobBtn.click()
    await expect(mobBtn).toHaveClass(/v-btn--active/)
    await page.locator('.v-main .v-img').first().scrollIntoViewIfNeeded()
    await expect(firstImg).toHaveAttribute('src', /\/instructions\/narrow_/)

    // Switch guide step tabs
    const lastTab = page.locator('[role="tab"]:has-text("Multi-Profile")').first()
    await expect(lastTab).toBeVisible()
    await lastTab.click()
    await expect(lastTab).toHaveAttribute('aria-selected', 'true')

    // Expand FAQ panel and assert answer content becomes visible
    const faqExpansion = page.locator('.v-expansion-panel').first()
    await expect(faqExpansion).toBeVisible()
    await faqExpansion.locator('.v-expansion-panel-title').click()
    await expect(faqExpansion.locator('.v-expansion-panel-text')).toBeVisible()
  })

  test('7. Language Switcher & Theme Toggle', async ({ page }) => {
    await page.goto('/')

    // Ensure initial locale is English
    await page.evaluate(() => {
      localStorage.setItem('bno_tracker_locale', 'en')
      if (window.__i18n__) {
        window.__i18n__.global.locale.value = 'en'
      }
    })

    // Toggle Language to Traditional Chinese (HK)
    const langBtn = page.locator('header button:has(.mdi-translate)').first()
    await langBtn.click()
    await page.waitForTimeout(400)

    // Verify text updated to Traditional Chinese
    await expect(page.locator('header')).toContainText('BNO 5+1 追蹤工具')

    // Verify localStorage preference saved as 'zh-HK'
    const savedLocale = await page.evaluate(() => localStorage.getItem('bno_tracker_locale'))
    expect(savedLocale).toBe('zh-HK')

    // Toggle Language back to English
    await langBtn.click()
    await page.waitForTimeout(400)

    // Verify header restored to English & preference saved as 'en'
    await expect(page.locator('header')).toContainText('BNO 5+1 Tracker')
    const restoredLocale = await page.evaluate(() => localStorage.getItem('bno_tracker_locale'))
    expect(restoredLocale).toBe('en')

    // Toggle Theme (Light <-> Dark) and assert Vuetify theme class changes
    const appEl = page.locator('.v-application').first()
    const initialIsDark = await appEl.evaluate((el) => el.classList.contains('v-theme--dark'))
    const themeBtn = page
      .locator('header button:has(.mdi-weather-sunny), header button:has(.mdi-weather-night)')
      .first()
    await expect(themeBtn).toBeVisible()
    await themeBtn.click()
    await expect
      .poll(async () => appEl.evaluate((el) => el.classList.contains('v-theme--dark')))
      .toBe(!initialIsDark)
  })

  test('9. Chinese Browser Locale Auto-Detection', async ({ browser }) => {
    // Create an isolated browser context with Chinese locale and no existing localStorage
    const context = await browser.newContext({
      locale: 'zh-HK',
    })
    const page = await context.newPage()
    await page.goto('/')
    await page.waitForTimeout(400)

    // Verify app auto-detected Chinese locale from browser
    await expect(page.locator('header')).toContainText('BNO 5+1 追蹤工具')
    await context.close()
  })

  test('10. Language Switcher Persistence Across Page Reloads', async ({ browser }) => {
    // Create an isolated browser context without any addInitScript overrides
    const context = await browser.newContext({
      locale: 'en-GB',
    })
    const page = await context.newPage()
    await page.goto('/')
    await page.waitForTimeout(400)

    // Verify initial load defaults to English
    await expect(page.locator('header')).toContainText('BNO 5+1 Tracker')

    // Toggle to Traditional Chinese
    const langBtn = page.locator('header button:has(.mdi-translate)').first()
    await langBtn.click()
    await page.waitForTimeout(400)
    await expect(page.locator('header')).toContainText('BNO 5+1 追蹤工具')

    // Reload page and verify Chinese choice was preserved via localStorage
    await page.reload()
    await page.waitForTimeout(400)
    await expect(page.locator('header')).toContainText('BNO 5+1 追蹤工具')

    // Toggle back to English
    const langBtn2 = page.locator('header button:has(.mdi-translate)').first()
    await langBtn2.click()
    await page.waitForTimeout(400)
    await expect(page.locator('header')).toContainText('BNO 5+1 Tracker')

    // Reload again and verify English choice was preserved via localStorage
    await page.reload()
    await page.waitForTimeout(400)
    await expect(page.locator('header')).toContainText('BNO 5+1 Tracker')

    await context.close()
  })

  test('8. Multi-Profile Management & Copy Record to Profile', async ({ page }) => {
    await page.goto('/')
    await page.waitForLoadState('networkidle')

    // Open right side navigation drawer (or verify already docked open on lg+)
    await ensureDrawerOpen(page)

    // Expand Profile Switcher section if collapsed
    const expandDown1 = page.locator('.v-navigation-drawer button:has(.mdi-chevron-down)').first()
    if (await expandDown1.isVisible()) {
      await expandDown1.click()
      await page.waitForTimeout(300)
    }

    // Click in-drawer "Add Profile" button to show input form
    const addProfileBtn = page
      .locator('.v-navigation-drawer button:has-text("Add Profile")')
      .first()
    if (await addProfileBtn.isVisible()) {
      await addProfileBtn.click()
      await page.waitForTimeout(300)

      // Fill profile name in text field and press Enter
      const nameInput = page.locator('.v-navigation-drawer input[type="text"]').last()
      await nameInput.fill('Spouse')
      await nameInput.press('Enter')
      await page.waitForTimeout(600)
    }

    // Configure Key Dates on active Spouse profile so it has a valid visa start date
    await page.evaluate(async () => {
      const appEl = document.querySelector('#app')
      if (appEl?._vnode?.component?.proxy?.$pinia) {
        const absentsStore = appEl._vnode.component.proxy.$pinia._s.get('absents')
        if (absentsStore) {
          absentsStore.setVisaAndArrivalDates({
            visaStartDate: '2021-06-01',
            visaExpiryDate: '2026-06-01',
            ukArrivalDate: '2021-06-15',
          })
        }
      }
    })

    // Expand Profile Switcher section if collapsed
    const expandDown2 = page.locator('.v-navigation-drawer button:has(.mdi-chevron-down)').first()
    if (await expandDown2.isVisible()) {
      await expandDown2.click()
      await page.waitForTimeout(300)
    }

    // Switch back to Main Applicant
    const mainApplicantItem = page
      .locator('.v-navigation-drawer .v-list-item:has-text("Main Applicant")')
      .first()
    if (await mainApplicantItem.isVisible()) {
      await mainApplicantItem.click()
      await page.waitForTimeout(500)
    }

    // Refresh page state to ensure the active profile is loaded (drawer stays docked on lg+ and closes below lg)
    await page.goto('/')
    await page.waitForLoadState('networkidle')

    // Log a trip in Main Applicant
    const dateInputs = page.locator('.v-main input[type="date"]')
    const textInputs = page.locator('.v-main input[type="text"]')

    if ((await dateInputs.count()) >= 2 && (await textInputs.count()) >= 1) {
      await dateInputs.nth(0).fill('2023-04-10')
      await textInputs.nth(0).fill('Paris Family Holiday')
      await dateInputs.nth(1).fill('2023-04-20')

      const addBtn = page.locator('button:has-text("Add Absence Record")').first()
      await addBtn.click()
      await page.waitForTimeout(600)

      // Verify trip is logged in the absence table
      await expect(page.locator('.v-main')).toContainText('Paris Family Holiday')

      // Open row actions menu (⋮)
      const rowActionsBtn = page
        .locator('tbody tr:has-text("Paris Family Holiday") button[title="Actions menu"]')
        .first()
      await rowActionsBtn.click()
      await page.waitForTimeout(300)

      // Click "Shared With..." item
      const shareMenuItem = page
        .locator(
          '.v-menu .v-list-item:has-text("Shared With"), .v-menu .v-list-item:has-text("同行成員"), .v-menu .v-list-item:has-text("Share with")',
        )
        .first()
      await expect(shareMenuItem).toBeVisible()
      await shareMenuItem.click()
      await page.waitForTimeout(400)

      // In Share Record dialog, select target profile (Spouse) and click "Save Selection"
      const shareDialog = page.locator('.v-dialog')
      await expect(shareDialog).toBeVisible()
      await expect(shareDialog).toContainText('Paris Family Holiday')

      // Click Spouse card to check it if not checked
      const spouseSelectCard = shareDialog.locator('.v-list .v-card:has-text("Spouse")').first()
      if (await spouseSelectCard.isVisible()) {
        const isChecked = await spouseSelectCard
          .locator('input[type="checkbox"]')
          .isChecked()
          .catch(() => false)
        if (!isChecked) {
          await spouseSelectCard.click()
          await page.waitForTimeout(200)
        }
      }

      // Click Save Selection button in dialog
      const shareBtn = shareDialog
        .locator(
          'button:has-text("Save Selection"), button:has-text("確認選擇"), button:has-text("Share Record")',
        )
        .first()
      await expect(shareBtn).toBeEnabled()
      await shareBtn.click()
      await page.waitForTimeout(500)

      // Switch profile to Spouse and verify record
      await ensureDrawerOpen(page)

      const expandDown3 = page.locator('.v-navigation-drawer button:has(.mdi-chevron-down)').first()
      if (await expandDown3.isVisible()) {
        await expandDown3.click()
        await page.waitForTimeout(300)
      }

      const spouseItem = page
        .locator('.v-navigation-drawer .v-list-item:has-text("Spouse")')
        .first()
      await expect(spouseItem).toBeVisible()
      await spouseItem.click()
      await page.waitForTimeout(500)

      await page.goto('/')
      await page.waitForLoadState('networkidle')

      // Verify shared trip is now present in Spouse's absence table
      await expect(page.locator('.v-main')).toContainText('Paris Family Holiday')

      // Toggle to Full View Mode and verify Shared With column & avatar
      const fullViewBtn = page
        .locator('button[value="full"], button:has-text("Full"), button:has-text("完整")')
        .first()
      if (await fullViewBtn.isVisible()) {
        await fullViewBtn.click()
        await page.waitForTimeout(400)

        // Verify Shared With column header
        await expect(
          page.locator('th:has-text("Shared With"), th:has-text("同行成員")'),
        ).toBeVisible()

        // Verify Main Applicant avatar initial 'M' is displayed for shared trip
        const sharedAvatar = page.locator(
          'tbody tr:has-text("Paris Family Holiday") .v-avatar:has-text("M")',
        )
        await expect(sharedAvatar).toBeVisible()
      }

      // Now test clearing: Switch back to Main Applicant and clear Spouse
      await ensureDrawerOpen(page)
      const expandDownClear = page
        .locator('.v-navigation-drawer button:has(.mdi-chevron-down)')
        .first()
      if (await expandDownClear.isVisible()) {
        await expandDownClear.click()
        await page.waitForTimeout(200)
      }
      const mainAppItem = page
        .locator('.v-navigation-drawer .v-list-item:has-text("Main Applicant")')
        .first()
      await expect(mainAppItem).toBeVisible()
      await mainAppItem.click()
      await page.waitForTimeout(500)
      await page.goto('/')
      await page.waitForLoadState('networkidle')

      const actionsBtn2 = page
        .locator('tbody tr:has-text("Paris Family Holiday") button[title="Actions menu"]')
        .first()
      await expect(actionsBtn2).toBeVisible()
      await actionsBtn2.click()
      const shareMenuItem2 = page
        .locator(
          '.v-overlay:visible .v-list-item:has-text("Shared With"), .v-overlay:visible .v-list-item:has-text("同行成員")',
        )
        .first()
      await expect(shareMenuItem2).toBeVisible()
      await shareMenuItem2.click()

      const shareDialog2 = page.locator('.v-dialog:visible')
      const spouseCard2 = shareDialog2.locator('.v-list .v-card:has-text("Spouse")').first()
      await expect(spouseCard2).toBeVisible()
      await spouseCard2.click() // Uncheck Spouse
      await shareDialog2
        .locator('button:has-text("Save Selection"), button:has-text("確認選擇")')
        .first()
        .click()
      await expect(shareDialog2).toBeHidden()

      // Switch back to Spouse and verify the unshared record was removed
      await ensureDrawerOpen(page)
      const expandDownAfter = page
        .locator('.v-navigation-drawer button:has(.mdi-chevron-down)')
        .first()
      if (await expandDownAfter.isVisible()) {
        await expandDownAfter.click()
      }
      await page.locator('.v-navigation-drawer .v-list-item:has-text("Spouse")').first().click()
      await page.waitForTimeout(500)
      await page.goto('/')
      await page.waitForLoadState('networkidle')
      await expect(page.locator('.v-main')).not.toContainText('Paris Family Holiday')
    }
  })

  test('11. Docked Right Navigation Drawer on LG Screens (>= 1145px)', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'LG docked drawer applies to desktop viewports')

    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/')
    await page.waitForLoadState('networkidle')

    const navDrawer = page.locator('.v-navigation-drawer')
    const scrim = page.locator('.v-navigation-drawer__scrim')
    const drawerBtn = page.locator('header button:has(.mdi-menu)').first()

    // Open by default on lg without clicking menu, docked (not temporary), no scrim
    await expect(navDrawer).toBeVisible()
    await expect(navDrawer).toHaveClass(/v-navigation-drawer--active/)
    await expect(navDrawer).not.toHaveClass(/v-navigation-drawer--temporary/)
    await expect(scrim).toHaveCount(0)

    // Remains open after navigating between routes
    const userGuideLink = navDrawer.locator('a[href*="instruction"]')
    await expect(userGuideLink).toBeVisible()
    await userGuideLink.click()
    await expect(page).toHaveURL(/.*instruction/)
    await expect(navDrawer).toHaveClass(/v-navigation-drawer--active/)

    // Remains collapsible and re-openable via top-bar menu button
    await drawerBtn.click()
    await expect(navDrawer).not.toHaveClass(/v-navigation-drawer--active/)
    await drawerBtn.click()
    await expect(navDrawer).toHaveClass(/v-navigation-drawer--active/)

    // Verify container-query absence workspace layout on desktop
    await page.goto('/')
    await page.waitForLoadState('networkidle')
    const sidebarCol = page.locator('.absence-sidebar-col')
    const recordsCol = page.locator('.absence-records-col')

    const isStackedAbove = async (topLoc, bottomLoc) => {
      const topBox = await topLoc.boundingBox()
      const bottomBox = await bottomLoc.boundingBox()
      if (!topBox || !bottomBox) return false
      return bottomBox.y > topBox.y
    }

    const isSideBySideLeftToRight = async (leftLoc, rightLoc) => {
      const leftBox = await leftLoc.boundingBox()
      const rightBox = await rightLoc.boundingBox()
      if (!leftBox || !rightBox) return false
      return rightBox.x > leftBox.x && Math.abs(rightBox.y - leftBox.y) < 10
    }

    // At 1280x800 with drawer open, workspace < 1040px stacks sidebar above records
    await expect.poll(() => isStackedAbove(sidebarCol, recordsCol)).toBe(true)

    // Collapsing the drawer at 1280x800 frees >= 1040px, placing sidebar beside records
    await drawerBtn.click()
    await expect(navDrawer).not.toHaveClass(/v-navigation-drawer--active/)
    await expect.poll(() => isSideBySideLeftToRight(recordsCol, sidebarCol)).toBe(true)

    // Re-open drawer and resize to 1440x900 (below xl 1545px): side-by-side even with docked drawer open
    await drawerBtn.click()
    await expect(navDrawer).toHaveClass(/v-navigation-drawer--active/)
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect.poll(() => isSideBySideLeftToRight(recordsCol, sidebarCol)).toBe(true)

    // Verify container-query DocumentView layout on desktop (at 1440x900 with docked drawer open)
    await page.goto('/documents')
    await page.waitForLoadState('networkidle')

    const topHeaderCol = page.locator('.doc-top-header')
    const topNiCol = page.locator('.doc-top-ni')
    const qualCols = page.locator('.doc-qual-col')
    const recordsDocCols = page.locator('.doc-records-col')

    await expect.poll(() => isSideBySideLeftToRight(topHeaderCol, topNiCol)).toBe(true)
    await expect(qualCols).toHaveCount(2)
    await expect.poll(() => isSideBySideLeftToRight(qualCols.nth(0), qualCols.nth(1))).toBe(true)
    await expect
      .poll(() => isSideBySideLeftToRight(recordsDocCols.nth(0), recordsDocCols.nth(1)))
      .toBe(true)

    // Ensure NI & qualification v-btn-toggle controls do not clip horizontally at 1440x900
    const toggles = page.locator('.doc-top-ni .v-btn-toggle, .doc-qual-col .v-btn-toggle')
    const toggleCount = await toggles.count()
    expect(toggleCount).toBe(3)
    for (let i = 0; i < toggleCount; i++) {
      const overflow = await toggles.nth(i).evaluate((el) => el.scrollWidth - el.clientWidth)
      expect(overflow).toBeLessThanOrEqual(2)
    }

    // At 1280x800 with drawer open, top row & address/checklist stack while Life in UK + English stay 2-up
    await page.setViewportSize({ width: 1280, height: 800 })
    await expect.poll(() => isStackedAbove(topHeaderCol, topNiCol)).toBe(true)
    await expect.poll(() => isSideBySideLeftToRight(qualCols.nth(0), qualCols.nth(1))).toBe(true)
    await expect.poll(() => isStackedAbove(recordsDocCols.nth(0), recordsDocCols.nth(1))).toBe(true)

    // Collapsing drawer at 1280x800 frees >= 1040px, placing top row & address/checklist side-by-side
    await drawerBtn.click()
    await expect(navDrawer).not.toHaveClass(/v-navigation-drawer--active/)
    await expect.poll(() => isSideBySideLeftToRight(topHeaderCol, topNiCol)).toBe(true)
    await expect.poll(() => isSideBySideLeftToRight(qualCols.nth(0), qualCols.nth(1))).toBe(true)
    await expect
      .poll(() => isSideBySideLeftToRight(recordsDocCols.nth(0), recordsDocCols.nth(1)))
      .toBe(true)

    // Re-open drawer before testing resize collapse below lg
    await drawerBtn.click()
    await expect(navDrawer).toHaveClass(/v-navigation-drawer--active/)

    // Resizing below lg (< 1145px) automatically collapses into temporary overlay mode
    await page.setViewportSize({ width: 1024, height: 768 })
    await expect(navDrawer).toHaveClass(/v-navigation-drawer--temporary/)
    await expect(navDrawer).not.toHaveClass(/v-navigation-drawer--active/)
  })

  test('12. Alert Icons Vertically Centered & Disclaimer Alert Compact', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/')
    await page.waitForLoadState('networkidle')

    const assertAllAlertIconsCentered = async (expectedMinCount) => {
      const alerts = page.locator('.v-main .v-alert:visible')
      const count = await alerts.count()
      expect(count).toBeGreaterThanOrEqual(expectedMinCount)

      for (let i = 0; i < count; i++) {
        const alert = alerts.nth(i)
        const prepend = alert.locator('> .v-alert__prepend')
        const content = alert.locator('> .v-alert__content')
        await expect(prepend).toHaveCount(1)

        const prependBox = await prepend.boundingBox()
        const contentBox = await content.boundingBox()
        expect(prependBox).not.toBeNull()
        expect(contentBox).not.toBeNull()

        // Prepend icon must sit beside content (not stacked above) and share its vertical midpoint
        expect(prependBox.x).toBeLessThan(contentBox.x)
        const prependMidY = prependBox.y + prependBox.height / 2
        const contentMidY = contentBox.y + contentBox.height / 2
        expect(Math.abs(prependMidY - contentMidY)).toBeLessThanOrEqual(4)
      }
    }

    const assertDisclaimerAlertLayout = async () => {
      // Disclaimer warning alert in the Absence Tracker card must remain compact (not stretched)
      // and sit directly below the privacy info alert with a compact gap
      const firstCard = page.locator('.v-main .v-card').first()
      const infoAlert = firstCard.locator('.v-alert:has(.mdi-shield-lock-outline)').first()
      const disclaimerAlert = firstCard
        .locator('.v-alert.text-warning, .v-alert:has(.mdi-alert-circle-outline)')
        .first()
      await expect(infoAlert).toBeVisible()
      await expect(disclaimerAlert).toBeVisible()
      const infoBox = await infoAlert.boundingBox()
      const alertBox = await disclaimerAlert.boundingBox()
      const contentBox = await disclaimerAlert.locator('> .v-alert__content').boundingBox()
      expect(infoBox).not.toBeNull()
      expect(alertBox).not.toBeNull()
      expect(contentBox).not.toBeNull()
      expect(alertBox.height - contentBox.height).toBeLessThanOrEqual(32)
      expect(alertBox.y - (infoBox.y + infoBox.height)).toBeLessThanOrEqual(20)
    }

    // 1) Initial state (visa dates unset: privacy, disclaimer, key-dates prompt)
    await assertAllAlertIconsCentered(3)
    await assertDisclaimerAlertLayout()

    // 2) Set Visa Start Date & UK Arrival Date so normal 5-year visa, ILR, and Citizenship alerts render
    await page.locator('button:has-text("Set Key Dates")').first().click()
    const dialogInputs = page.locator('.v-dialog input[type="date"]')
    await dialogInputs.nth(0).fill('2022-09-23')
    await dialogInputs.nth(2).fill('2022-10-21')
    await page.locator('.v-dialog button:has-text("Save Dates")').first().click()
    await expect(page.locator('.v-dialog')).toBeHidden()
    await expect(page.locator('.v-main .v-alert:has(.mdi-clock-start)')).toHaveCount(2)

    await assertAllAlertIconsCentered(5)
    await assertDisclaimerAlertLayout()

    // 3) Verify zh-HK locale (2-line disclaimer + Chinese earliest-date banners)
    const langBtn = page.locator('header button:has(.mdi-translate)').first()
    await expect(langBtn).toBeVisible()
    await langBtn.click()
    await expect(page.locator('header')).toContainText('BNO 5+1 追蹤工具')
    await expect(page.locator('.v-main .v-alert:has(.mdi-clock-start)')).toHaveCount(2)

    await assertAllAlertIconsCentered(5)
    await assertDisclaimerAlertLayout()
  })

  test('13. Absence Editor Dynamic Minimum Dates & Same-Day Validation', async ({ page }) => {
    await page.goto('/')
    await page.waitForLoadState('networkidle')

    const editorCard = page
      .locator('.v-main .v-card')
      .filter({ hasText: /Add Absence Record|Edit Absence Record/ })
      .first()
    const editorDateInputs = editorCard.locator('input[type="date"]')

    // 1) Before key dates are set, neither Departure nor Return has a min or max attribute
    await expect(editorDateInputs).toHaveCount(2)
    await expect(editorDateInputs.nth(0)).not.toHaveAttribute('min', /.*/)
    await expect(editorDateInputs.nth(1)).not.toHaveAttribute('min', /.*/)
    await expect(editorDateInputs.nth(0)).not.toHaveAttribute('max', /.*/)
    await expect(editorDateInputs.nth(1)).not.toHaveAttribute('max', /.*/)

    // 2) Set Key Dates (Visa Start = 2021-06-01, UK Arrival = 2021-06-15)
    await page.locator('button:has-text("Set Key Dates")').first().click()
    const dialogInputs = page.locator('.v-dialog input[type="date"]')
    await dialogInputs.nth(0).fill('2021-06-01')
    await dialogInputs.nth(2).fill('2021-06-15')
    await page.locator('.v-dialog button:has-text("Save Dates")').first().click()
    await expect(page.locator('.v-dialog')).toBeHidden()

    // 3) Departure stays unconstrained; Return gets max(visaStartDate, ukArrivalDate)
    await expect(editorDateInputs.nth(0)).not.toHaveAttribute('min', /.*/)
    await expect(editorDateInputs.nth(1)).toHaveAttribute('min', '2021-06-15')

    // 4) Fill Departure -> Return min updates dynamically
    await editorDateInputs.nth(0).fill('2022-07-01')
    await expect(editorDateInputs.nth(1)).toHaveAttribute('min', '2022-07-01')

    // 5) Add blank intermediate stop -> both Stop 1 and Return cascade from Departure; no max attributes
    await editorCard.locator('button:has-text("Add Stop")').click()
    await expect(editorDateInputs).toHaveCount(3)
    await expect(editorDateInputs.nth(1)).toHaveAttribute('min', '2022-07-01')
    await expect(editorDateInputs.nth(2)).toHaveAttribute('min', '2022-07-01')
    await expect(editorDateInputs.nth(0)).not.toHaveAttribute('max', /.*/)
    await expect(editorDateInputs.nth(1)).not.toHaveAttribute('max', /.*/)
    await expect(editorDateInputs.nth(2)).not.toHaveAttribute('max', /.*/)

    // 6) Fill Stop 1 -> Return min updates dynamically
    await editorDateInputs.nth(1).fill('2022-07-05')
    await expect(editorDateInputs.nth(2)).toHaveAttribute('min', '2022-07-05')

    // 7) Move Departure past Stop 1 -> non-destructive, error shown, submit disabled
    await editorDateInputs.nth(0).fill('2022-07-10')
    await expect(editorDateInputs.nth(1)).toHaveValue('2022-07-05')
    await expect(editorDateInputs.nth(1)).toHaveAttribute('min', '2022-07-10')
    await expect(editorDateInputs.nth(2)).toHaveAttribute('min', '2022-07-10')
    await expect(editorCard).toContainText('Dates must be in chronological order.')
    const submitBtn = editorCard.locator('button[type="submit"]')
    await expect(submitBtn).toBeDisabled()

    // 8) Set same-day Stop 1 and Return -> error clears, 0 full days, submits cleanly
    await editorDateInputs.nth(1).fill('2022-07-10')
    await editorDateInputs.nth(2).fill('2022-07-10')
    await editorCard.locator('input[type="text"]').first().fill('Paris Day Trip')
    await expect(editorCard).not.toContainText('Dates must be in chronological order.')
    await expect(editorCard).toContainText('0 day(s)')
    await expect(submitBtn).toBeEnabled()
    await submitBtn.click()
    await expect(page.locator('.v-main')).toContainText('Paris Day Trip')
  })

  test.describe('14. ZIP Export Web Share & Direct Download Fallback', () => {
    const stubWebShare = async (page, mode) => {
      await page.evaluate((shareMode) => {
        const setNavProp = (name, value) => {
          Object.defineProperty(navigator, name, {
            configurable: true,
            writable: true,
            value,
          })
        }

        window.__shareCalls = []
        window.__unexpectedShareCalled = false
        window.__resolveShare = null

        if (shareMode === 'missing') {
          setNavProp('canShare', undefined)
          setNavProp('share', undefined)
          return
        }

        if (shareMode === 'canShareFalse') {
          setNavProp('canShare', () => false)
          setNavProp('share', async () => {
            window.__unexpectedShareCalled = true
          })
          return
        }

        if (shareMode === 'canShareThrows') {
          setNavProp('canShare', () => {
            throw new TypeError('Unsupported share data')
          })
          setNavProp('share', async () => {
            window.__unexpectedShareCalled = true
          })
          return
        }

        setNavProp('canShare', (data) => Array.isArray(data?.files) && data.files.length === 1)
        if (shareMode === 'resolveDeferred') {
          setNavProp('share', async (data) => {
            window.__shareCalls.push({
              keys: Object.keys(data),
              fileName: data.files[0].name,
              fileType: data.files[0].type,
              fileSize: data.files[0].size,
            })
            await new Promise((resolve) => {
              window.__resolveShare = resolve
            })
          })
        } else if (shareMode === 'abort') {
          setNavProp('share', async () => {
            throw new DOMException('Share canceled', 'AbortError')
          })
        } else if (shareMode === 'notAllowed') {
          setNavProp('share', async () => {
            throw new DOMException('Gesture expired', 'NotAllowedError')
          })
        }
      }, mode)
    }

    const prepareExportDrawer = async (page) => {
      await page.goto('/')
      await page.waitForLoadState('networkidle')
      await ensureDrawerOpen(page)
      return page.locator('.v-navigation-drawer .v-list-item:has-text("Export Data")').first()
    }

    const assertFallbackDownload = async (page, mode) => {
      const exportItem = await prepareExportDrawer(page)
      await stubWebShare(page, mode)
      const downloadPromise = page.waitForEvent('download')
      await exportItem.click()
      const download = await downloadPromise
      expect(download.suggestedFilename()).toMatch(/^bno-5plus1-tracker-backup_.*\.zip$/)
      await expect(page.locator('.v-snackbar')).toContainText(/data & documents exported to ZIP/i)
    }

    test('shares files-only payload, disables item while exporting, and blocks double-click', async ({
      page,
    }) => {
      let downloadCount = 0
      page.on('download', () => {
        downloadCount += 1
      })

      const exportItem = await prepareExportDrawer(page)
      await stubWebShare(page, 'resolveDeferred')

      await exportItem.click()
      await page.waitForFunction(() => typeof window.__resolveShare === 'function')
      await expect(exportItem).toHaveClass(/v-list-item--disabled/)
      await exportItem.click({ force: true })
      await page.evaluate(() => window.__resolveShare())
      await expect(exportItem).not.toHaveClass(/v-list-item--disabled/)
      await expect(page.locator('.v-snackbar')).toContainText(/data & documents exported to ZIP/i)

      const shareCalls = await page.evaluate(() => window.__shareCalls)
      expect(shareCalls).toHaveLength(1)
      expect(shareCalls[0].keys).toEqual(['files'])
      expect(shareCalls[0].fileName).toMatch(/^bno-5plus1-tracker-backup_.*\.zip$/)
      expect(shareCalls[0].fileType).toBe('application/zip')
      expect(shareCalls[0].fileSize).toBeGreaterThan(0)
      expect(downloadCount).toBe(0)
    })

    test('falls back to direct download when share is cancelled (AbortError)', async ({ page }) => {
      await assertFallbackDownload(page, 'abort')
    })

    test('falls back to direct download when share fails (NotAllowedError)', async ({ page }) => {
      await assertFallbackDownload(page, 'notAllowed')
    })

    test('falls back to direct download when canShare returns false', async ({ page }) => {
      await assertFallbackDownload(page, 'canShareFalse')
      expect(await page.evaluate(() => window.__unexpectedShareCalled)).toBe(false)
    })

    test('falls back to direct download when canShare throws', async ({ page }) => {
      await assertFallbackDownload(page, 'canShareThrows')
      expect(await page.evaluate(() => window.__unexpectedShareCalled)).toBe(false)
    })

    test('falls back to direct download when navigator.share / canShare are missing', async ({
      page,
    }) => {
      await assertFallbackDownload(page, 'missing')
    })
  })

  test.describe('15. Per-Profile Document Vault Isolation & One-Way Sharing', () => {
    const ensureDrawerClosed = async (page) => {
      const navDrawer = page.locator('.v-navigation-drawer')
      const shouldClose = await navDrawer.evaluate(
        (el) =>
          el.classList.contains('v-navigation-drawer--temporary') &&
          el.classList.contains('v-navigation-drawer--active'),
      )
      if (shouldClose) {
        const scrim = page.locator('.v-navigation-drawer__scrim')
        if (await scrim.isVisible().catch(() => false)) {
          await scrim.click({ position: { x: 16, y: 160 } })
        } else {
          await page.locator('header button:has(.mdi-menu)').first().click()
        }
        await expect(navDrawer).not.toHaveClass(/v-navigation-drawer--active/)
      }
    }

    const createSpouseProfile = async (page) => {
      await ensureDrawerOpen(page)
      const expandBtn = page.locator('.v-navigation-drawer button:has(.mdi-chevron-down)').first()
      if (await expandBtn.isVisible()) {
        await expandBtn.click()
      }
      const addProfileBtn = page
        .locator('.v-navigation-drawer button:has-text("Add Profile")')
        .first()
      await expect(addProfileBtn).toBeVisible()
      await addProfileBtn.click()
      const nameInput = page.locator('.v-navigation-drawer input[type="text"]').last()
      await nameInput.fill('Spouse')
      await nameInput.press('Enter')
      await expect(page.locator('.v-navigation-drawer')).toContainText('Spouse')
      await ensureDrawerClosed(page)
    }

    const switchToProfile = async (page, name) => {
      await ensureDrawerOpen(page)
      const expandBtn = page.locator('.v-navigation-drawer button:has(.mdi-chevron-down)').first()
      if (await expandBtn.isVisible()) {
        await expandBtn.click()
      }
      const item = page.locator(`.v-navigation-drawer .v-list-item:has-text("${name}")`).first()
      await expect(item).toBeVisible()
      await item.click()
      await page.waitForLoadState('networkidle')
      await ensureDrawerClosed(page)
    }

    const uploadVaultFile = async (page, filePayload) => {
      const openUploadBtn = page.locator('.v-main button:has-text("Upload Files")').first()
      await expect(openUploadBtn).toBeVisible()
      await openUploadBtn.click()
      const uploadDialog = page.locator('.v-dialog:visible')
      await expect(uploadDialog).toBeVisible()
      const fileInput = uploadDialog.locator('input[type="file"][multiple]').first()
      await fileInput.setInputFiles(filePayload)
      const confirmBtn = uploadDialog.locator('button:has-text("Upload")').last()
      await expect(confirmBtn).toBeVisible()
      await confirmBtn.click()
      await expect(uploadDialog).toBeHidden()
    }

    test('isolates vaults across reload, blocks duplicate content, shares one-way with (2) suffix, handles scope-aware delete, Clear All, and single-profile ZIP export/replace-import', async ({
      page,
    }) => {
      await page.goto('/documents')
      await page.waitForLoadState('networkidle')

      // 1. Create Spouse profile (automatically switches to Spouse) & upload distinct file
      await createSpouseProfile(page)
      await uploadVaultFile(page, {
        name: 'council_tax.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('Spouse distinct council tax PDF'),
      })
      await expect(page.locator('.v-main')).toContainText('council_tax.pdf')

      // Reload persistence: Spouse's file remains after full reload
      await page.reload()
      await page.waitForLoadState('networkidle')
      await expect(page.locator('.v-main')).toContainText('council_tax.pdf')

      // Switch to Main Applicant -> vault is isolated (does not see Spouse's file)
      await switchToProfile(page, 'Main Applicant')
      await expect(page.locator('.v-main')).not.toContainText('council_tax.pdf')

      // Upload Main Applicant's council_tax.pdf with different bytes
      const sharedContent = Buffer.from('Shared household council tax PDF bytes')
      await uploadVaultFile(page, {
        name: 'council_tax.pdf',
        mimeType: 'application/pdf',
        buffer: sharedContent,
      })
      await expect(page.locator('.v-main')).toContainText('council_tax.pdf')

      // Duplicate content under a different filename shows duplicate-content notice
      await uploadVaultFile(page, {
        name: 'council_tax_dup.pdf',
        mimeType: 'application/pdf',
        buffer: sharedContent,
      })
      await expect(page.locator('.v-snackbar')).toContainText(
        /already in this vault|council_tax\.pdf/i,
      )

      // 2. Share Main Applicant's council_tax.pdf to Spouse
      const actionsBtn = page
        .locator('tbody tr:has-text("council_tax.pdf") button[title="File actions"]')
        .first()
      await actionsBtn.click()
      await page
        .locator('.v-overlay:visible .v-list-item:has-text("Share to Profile")')
        .first()
        .click()

      const shareDialog = page.locator('.v-dialog:visible')
      await expect(shareDialog).toBeVisible()
      await shareDialog.locator('.v-list .v-card:has-text("Spouse")').first().click()
      await shareDialog.locator('button:has-text("Share Document")').click()
      await expect(shareDialog).toBeHidden()

      // Avatar chip for Spouse appears on the shared row
      await expect(
        page.locator('tbody tr:has-text("council_tax.pdf") .v-avatar:has-text("S")').first(),
      ).toBeVisible()

      // Re-opening Share dialog shows Spouse disabled with "Already in profile"
      await actionsBtn.click()
      await page
        .locator('.v-overlay:visible .v-list-item:has-text("Share to Profile")')
        .first()
        .click()
      const reopenedShareDialog = page.locator('.v-dialog:visible')
      await expect(reopenedShareDialog).toContainText('Already in profile')
      await reopenedShareDialog.locator('button:has-text("Cancel")').first().click()

      // 4a. Single-profile ZIP export for Main Applicant (verify only Main's file is inside)
      await ensureDrawerOpen(page)
      const [exportDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('.v-navigation-drawer .v-list-item:has-text("Export")').first().click(),
      ])
      const exportedZipPath = await exportDownload.path()
      await ensureDrawerClosed(page)
      expect(exportedZipPath).toBeTruthy()
      const exportedZip = await JSZip.loadAsync(fs.readFileSync(exportedZipPath))
      const zipFileEntries = Object.keys(exportedZip.files).filter(
        (name) => name.startsWith('files/') && !exportedZip.files[name].dir,
      )
      expect(zipFileEntries).toHaveLength(1)
      expect(zipFileEntries[0]).toContain('council_tax.pdf')
      const manifestContent = await exportedZip.file('files-manifest.yaml').async('string')
      expect(manifestContent).toContain('council_tax.pdf')

      // 3. Scope-aware delete in Main Applicant (confirm removal while Spouse keeps its copy)
      await actionsBtn.click()
      await page.locator('.v-overlay:visible .v-list-item:has-text("Delete")').first().click()
      const deleteDialogShared = page.locator('.v-dialog:visible')
      await expect(deleteDialogShared).toContainText(/other profile|kept/i)
      await deleteDialogShared.locator('button:has-text("Delete")').last().click()
      await expect(page.locator('.v-main')).not.toContainText('council_tax.pdf')

      // Switch to Spouse -> receives auto-suffixed council_tax (2).pdf alongside its original file
      await switchToProfile(page, 'Spouse')
      await expect(page.locator('.v-main')).toContainText('council_tax.pdf')
      await expect(page.locator('.v-main')).toContainText('council_tax (2).pdf')

      // Preview ("Open in new tab") check on Spouse's shared copy
      // Headless Chromium shell lacks the PDF viewer plugin, so blob: application/pdf
      // popups remain at about:blank; verify the popup opens and a non-empty PDF blob URL is created.
      await page.evaluate(() => {
        window.__previewBlobUrls = []
        const origCreate = URL.createObjectURL.bind(URL)
        URL.createObjectURL = (blob) => {
          const url = origCreate(blob)
          if (blob && blob.type === 'application/pdf') {
            window.__previewBlobUrls.push({ url, type: blob.type, size: blob.size })
          }
          return url
        }
      })
      const sharedSpouseActionsBtn = page
        .locator('tbody tr:has-text("council_tax (2).pdf") button[title="File actions"]')
        .first()
      await sharedSpouseActionsBtn.click()
      const [previewPopup] = await Promise.all([
        page.waitForEvent('popup'),
        page.locator('.v-overlay:visible .v-list-item:has-text("Open in new tab")').first().click(),
      ])
      await page.waitForFunction(() => (window.__previewBlobUrls || []).length > 0)
      const previewBlobs = await page.evaluate(() => window.__previewBlobUrls)
      expect(previewBlobs[0].url).toMatch(/^blob:/)
      expect(previewBlobs[0].type).toBe('application/pdf')
      expect(previewBlobs[0].size).toBeGreaterThan(0)
      await previewPopup.close()

      // Download check on Spouse's shared copy
      await expect(
        page.locator('.v-overlay:visible .v-list-item:has-text("Open in new tab")'),
      ).toHaveCount(0)
      await sharedSpouseActionsBtn.click()
      const [sharedDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('.v-overlay:visible .v-list-item:has-text("Download")').first().click(),
      ])
      expect(sharedDownload.suggestedFilename()).toBe('council_tax (2).pdf')

      // Permanent delete confirmation for the formerly shared copy council_tax (2).pdf
      await expect(page.locator('.v-overlay:visible .v-list-item:has-text("Delete")')).toHaveCount(
        0,
      )
      await sharedSpouseActionsBtn.click()
      await page.locator('.v-overlay:visible .v-list-item:has-text("Delete")').first().click()
      const deleteDialogPermanent = page.locator('.v-dialog:visible')
      await expect(deleteDialogPermanent).toContainText(/permanently|cannot be undone/i)
      await deleteDialogPermanent.locator('button:has-text("Delete")').last().click()
      await expect(page.locator('.v-main')).not.toContainText('council_tax (2).pdf')
      await expect(page.locator('.v-main')).toContainText('council_tax.pdf')

      // 4b. Replace-import Main Applicant's exported ZIP into Main Applicant after uploading an extra file
      await switchToProfile(page, 'Main Applicant')
      await uploadVaultFile(page, {
        name: 'temp_before_import.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('Temporary file that ZIP replace removes'),
      })
      await expect(page.locator('.v-main')).toContainText('temp_before_import.pdf')

      const appImportInput = page.locator('input[type="file"][accept=".zip,.yaml,.yml"]').first()
      await appImportInput.setInputFiles({
        name: exportDownload.suggestedFilename(),
        mimeType: 'application/zip',
        buffer: fs.readFileSync(exportedZipPath),
      })
      await expect(page.locator('.v-main')).toContainText('council_tax.pdf')
      await expect(page.locator('.v-main')).not.toContainText('temp_before_import.pdf')

      // Verify Spouse's vault remains intact after replace-import on Main Applicant
      await switchToProfile(page, 'Spouse')
      await expect(page.locator('.v-main')).toContainText('council_tax.pdf')

      // Switch back to Main Applicant and verify Clear All removes active profile's vault items
      await switchToProfile(page, 'Main Applicant')
      await ensureDrawerOpen(page)
      await page.locator('.v-navigation-drawer .v-list-item:has-text("Clear")').first().click()
      const clearDialog = page.locator('.v-dialog:visible')
      await expect(clearDialog).toBeVisible()
      await clearDialog.locator('button:has-text("Clear")').last().click()
      await expect(page.locator('.v-main')).not.toContainText('council_tax.pdf')
    })
  })

  test('16. Absence Edit, Multi-Stop Removal, Sorting, Date Range Query & Delayed ILR', async ({
    page,
  }) => {
    await page.goto('/')
    await page.waitForLoadState('networkidle')

    // Set key dates with a custom short Visa Expiry (30 months) to trigger Visa Extension Needed
    await page.locator('button:has-text("Set Key Dates")').first().click()
    const keyDialog = page.locator('.v-dialog:visible')
    const keyInputs = keyDialog.locator('input[type="date"]')
    await keyInputs.nth(0).fill('2021-06-01')
    await keyInputs.nth(1).fill('2023-12-01')
    await keyInputs.nth(2).fill('2021-06-01')
    await keyDialog.locator('button:has-text("Save Dates")').click()
    await expect(keyDialog).toBeHidden()
    await expect(page.locator('.v-main')).toContainText('Custom Expiry')
    await expect(page.locator('.v-main')).toContainText(/Extension Needed|Visa.*Expired/i)

    // Add stop then remove stop, add a trip, edit inline
    const editorCard = page
      .locator('.v-main .v-card')
      .filter({ hasText: /Add Absence Record|Edit Absence Record/ })
      .first()
    await editorCard.locator('button:has-text("Add Stop")').click()
    await expect(editorCard.locator('input[type="date"]')).toHaveCount(3)
    await editorCard
      .locator('button:has-text("Remove Stop"), button[title*="Remove"]')
      .first()
      .click()
    await expect(editorCard.locator('input[type="date"]')).toHaveCount(2)

    const dateInputs = editorCard.locator('input[type="date"]')
    await dateInputs.nth(0).fill('2022-01-01')
    await editorCard.locator('input[type="text"]').first().fill('Short Trip')
    await dateInputs.nth(1).fill('2022-01-11')
    await editorCard.locator('button[type="submit"]').click()
    await expect(page.locator('.v-main')).toContainText('Short Trip')

    // Inline Edit Record -> Update Record
    await page
      .locator('tbody tr:has-text("Short Trip") button[title="Actions menu"]')
      .first()
      .click()
    await page.locator('.v-overlay:visible .v-list-item:has-text("Edit Record")').first().click()
    await expect(editorCard).toContainText('Edit Absence Record')
    await editorCard.locator('input[type="text"]').first().fill('Short Trip Updated')
    await editorCard.locator('button:has-text("Update Record")').click()
    await expect(page.locator('.v-main')).toContainText('Short Trip Updated')

    // Add a >180 day trip to trigger delayed ILR window warning
    await dateInputs.nth(0).fill('2023-01-01')
    await editorCard.locator('input[type="text"]').first().fill('Long Sabbatical')
    await dateInputs.nth(1).fill('2023-08-01')
    await editorCard.locator('button[type="submit"]').click()
    await expect(page.locator('.v-main')).toContainText(/Delayed/i)

    // Sort by Full Days header toggles ascending/descending row order
    const daysHeader = page.locator('thead th:has-text("Full Days")').first()
    await daysHeader.click()
    await expect(page.locator('tbody tr').nth(0)).toContainText('Short Trip Updated')
    await expect(page.locator('tbody tr').nth(1)).toContainText('Long Sabbatical')
    await daysHeader.click()
    await expect(page.locator('tbody tr').nth(0)).toContainText('Long Sabbatical')
    await expect(page.locator('tbody tr').nth(1)).toContainText('Short Trip Updated')

    // Custom Date Range Query updates live and Reset restores full range
    const queryCard = page
      .locator('.v-main .v-card')
      .filter({ hasText: /Custom Date Range/i })
      .first()
    const queryInputs = queryCard.locator('input[type="date"]')
    await queryInputs.nth(0).fill('2022-01-01')
    await queryInputs.nth(1).fill('2022-12-31')
    await expect(queryCard).toContainText('9')
    await queryCard.locator('button:has-text("Reset to Max Range")').click()
    await expect(queryInputs.nth(0)).toHaveValue('2021-06-01')
  })

  test('17. Document Qualifications (NI, Life in UK, English), Checklist & Address CRUD', async ({
    page,
  }) => {
    await page.goto('/documents')
    await page.waitForLoadState('networkidle')

    // National Insurance formatting & auto-promotion
    const niCard = page
      .locator('.v-main .v-card')
      .filter({ hasText: /National Insurance Number/i })
      .first()
    const niInput = niCard.locator('input[type="text"]').first()
    await niInput.fill('qq123456a')
    await expect(niInput).toHaveValue('QQ 12 34 56 A')

    // Life in the UK test passed updates readiness percentage
    const liukCard = page
      .locator('.doc-qual-col .v-card')
      .filter({ hasText: /Life in the UK Test/i })
      .first()
    await liukCard.locator('button:has-text("Passed")').first().click()
    await expect(page.locator('.doc-top-header')).toContainText('25%')

    // English pathway toggle hides SELT dropdowns for UK University Degree
    const engCard = page
      .locator('.doc-qual-col .v-card')
      .filter({ hasText: /English Language Requirement/i })
      .first()
    await engCard.locator('.v-select').first().click()
    await page
      .locator('.v-overlay:visible .v-list-item:has-text("UK University Degree")')
      .first()
      .click()
    await expect(engCard).not.toContainText('CEFR Level')

    // Residence Checklist: expand Year 1, add custom evidence (default category is Housing)
    const y1Panel = page.locator('.v-expansion-panel').first()
    await y1Panel.locator('.v-expansion-panel-title').click()
    await y1Panel.locator('button:has-text("Add Custom")').first().click()
    const customDialog = page.locator('.v-dialog:visible')
    await expect(customDialog).toContainText('Housing')
    await expect(customDialog).not.toContainText('Housing & Utilities')
    await customDialog.locator('input[type="text"]').first().fill('Tenancy Renewal Letter')
    await customDialog.locator('button:has-text("Save")').click()
    await expect(y1Panel).toContainText('Tenancy Renewal Letter')

    // Address History: Current Address disables Move-Out Date
    await page.locator('.v-main button:has-text("Add Address")').first().click()
    const addrDialog = page.locator('.v-dialog:visible')
    await addrDialog.locator('input[placeholder*="10 Downing Street"]').fill('42 High Street')
    await addrDialog.locator('input[type="date"]').first().fill('2024-01-01')
    await addrDialog.locator('input[type="checkbox"]').first().check()
    await expect(addrDialog.locator('input[type="date"]').nth(1)).toBeDisabled()
    await addrDialog.locator('button:has-text("Save")').click()
    await expect(page.locator('.v-main')).toContainText('42 High Street')
    await expect(page.locator('.v-main')).toContainText('Present')

    // Edit & Delete Address
    await page
      .locator('tbody tr:has-text("42 High Street") button[title="Actions"]')
      .first()
      .click()
    await page.locator('.v-overlay:visible .v-list-item:has-text("Edit Address")').first().click()
    const editAddrDialog = page.locator('.v-dialog:visible')
    await editAddrDialog
      .locator('input[placeholder*="10 Downing Street"]')
      .fill('42 High Street Updated')
    await editAddrDialog.locator('button:has-text("Save")').click()
    await expect(page.locator('.v-main')).toContainText('42 High Street Updated')

    await page
      .locator('tbody tr:has-text("42 High Street Updated") button[title="Actions"]')
      .first()
      .click()
    await page.locator('.v-overlay:visible .v-list-item:has-text("Delete Address")').first().click()
    const delAddrDialog = page.locator('.v-dialog:visible')
    await delAddrDialog.locator('button:has-text("Delete")').last().click()
    await expect(page.locator('.v-main')).not.toContainText('42 High Street Updated')
  })

  test('18. Vault Linking Reset on Year Change, Router Redirects & YAML Import', async ({
    page,
  }) => {
    // Verify legacy route redirects
    await page.goto('/guide')
    await expect(page).toHaveURL(/.*instruction/)
    await page.goto('/info')
    await expect(page).toHaveURL(/.*reference/)

    await page.goto('/documents')
    await page.waitForLoadState('networkidle')

    // Upload a PDF via Upload Files dialog
    await page.locator('.v-main button:has-text("Upload Files")').first().click()
    const uploadDialog = page.locator('.v-dialog:visible')
    await uploadDialog
      .locator('input[type="file"][multiple]')
      .first()
      .setInputFiles({
        name: 'tax_doc.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('Sample tax document PDF'),
      })
    await uploadDialog.locator('button:has-text("Upload")').last().click()
    await expect(uploadDialog).toBeHidden()
    await expect(page.locator('.v-main')).toContainText('tax_doc.pdf')

    // Open Link Document dialog, pick Year 1 item, switch to Year 2 -> item resets and Save disabled
    await page
      .locator('tbody tr:has-text("tax_doc.pdf") button[title="File actions"]')
      .first()
      .click()
    await page.locator('.v-overlay:visible .v-list-item:has-text("Link Document")').first().click()
    const linkDialog = page.locator('.v-dialog:visible')
    const yearSelect = linkDialog.locator('.v-select').nth(1)
    const itemSelect = linkDialog.locator('.v-select').nth(2)

    await itemSelect.click()
    await page.locator('.v-overlay:visible .v-list-item').first().click()
    const saveLinkBtn = linkDialog.locator('button:has-text("Save")').last()
    await expect(saveLinkBtn).toBeEnabled()

    await yearSelect.click()
    await page.locator('.v-overlay:visible .v-list-item:has-text("Year 2")').first().click()
    await expect(saveLinkBtn).toBeDisabled()
    await linkDialog.locator('button:has-text("Cancel")').first().click()

    // Standalone YAML import via hidden file input
    const appImportInput = page.locator('input[type="file"][accept=".zip,.yaml,.yml"]').first()
    await appImportInput.setInputFiles({
      name: 'backup.yaml',
      mimeType: 'text/yaml',
      buffer: Buffer.from('version: 1\nvisa_start_date: 2022-05-01\nabsences: []\n'),
    })
    await expect(page.locator('.v-snackbar').filter({ hasText: /Import complete!/i })).toBeVisible()
    await page.goto('/')
    await page.waitForLoadState('networkidle')
    await expect(page.locator('.v-main')).toContainText('2022-05-01')
  })
})
