package main

import (
	"context"
	"log"
	"math/rand/v2"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/signalfx/splunk-otel-go/distro"
	"go.opentelemetry.io/contrib/instrumentation/github.com/gin-gonic/gin/otelgin"
)

type account struct {
	BankCode      string `json:"bankCode"`
	BankName      string `json:"bankName"`
	AccountNumber string `json:"accountNumber"`
	AccountName   string `json:"accountName"`
	Status        string `json:"status"`
}

type bank struct {
	Code   string `json:"code"`
	Name   string `json:"name"`
	Bifast bool   `json:"bifast"`
}

type chaosState struct {
	LatencyMs         int      `json:"latencyMs"`
	ForceError        *string  `json:"forceError"`
	RandomFailureRate float64  `json:"randomFailureRate"`
	AllowedErrors     []string `json:"allowedErrors,omitempty"`
}

var allowedFaults = []string{"INVALID_ACCOUNT", "BANK_MAINTENANCE", "RATE_LIMIT"}

var banks = []bank{
	{Code: "014", Name: "BCA", Bifast: true},
	{Code: "002", Name: "BRI", Bifast: true},
	{Code: "008", Name: "Mandiri", Bifast: true},
	{Code: "009", Name: "BNI", Bifast: true},
	{Code: "022", Name: "CIMB Niaga", Bifast: true},
	{Code: "013", Name: "Permata", Bifast: true},
	{Code: "011", Name: "Danamon", Bifast: true},
	{Code: "200", Name: "BTN", Bifast: true},
}

var directory = map[string]account{}

func init() {
	entries := []account{
		{BankCode: "014", BankName: "BCA", AccountNumber: "1234567890", AccountName: "DEMO USER", Status: "ACTIVE"},
		{BankCode: "002", BankName: "BRI", AccountNumber: "9876543210", AccountName: "SITI RAHMA", Status: "ACTIVE"},
		{BankCode: "008", BankName: "Mandiri", AccountNumber: "1122334455", AccountName: "BUDI SANTOSO", Status: "ACTIVE"},
		{BankCode: "009", BankName: "BNI", AccountNumber: "5566778899", AccountName: "DEWI LESTARI", Status: "ACTIVE"},
		{BankCode: "022", BankName: "CIMB Niaga", AccountNumber: "9988776655", AccountName: "ANDI WIJAYA", Status: "ACTIVE"},
		{BankCode: "013", BankName: "Permata", AccountNumber: "6677889900", AccountName: "LINDA KUSUMA", Status: "ACTIVE"},
		{BankCode: "011", BankName: "Danamon", AccountNumber: "4455667788", AccountName: "RIZKY PRATAMA", Status: "ACTIVE"},
		{BankCode: "200", BankName: "BTN", AccountNumber: "3344556677", AccountName: "AGUS SETIAWAN", Status: "ACTIVE"},
		{BankCode: "008", BankName: "Mandiri", AccountNumber: "1000000001", AccountName: "CLOSED ACCOUNT", Status: "CLOSED"},
	}
	for _, entry := range entries {
		directory[key(entry.BankCode, entry.AccountNumber)] = entry
	}
}

func key(bankCode, accountNumber string) string {
	return bankCode + ":" + accountNumber
}

var (
	chaosMu sync.RWMutex
	chaos   chaosState
)

func main() {
	sdk, err := distro.Run()
	if err != nil {
		log.Printf("splunk otel disabled: %s", err.Error())
	} else {
		defer func() {
			if shutdownErr := sdk.Shutdown(context.Background()); shutdownErr != nil {
				log.Printf("splunk otel shutdown: %s", shutdownErr.Error())
			}
		}()
	}

	gin.SetMode(gin.ReleaseMode)
	router := gin.New()
	router.Use(
		otelgin.Middleware(serviceName(), otelgin.WithFilter(func(request *http.Request) bool {
			return request.URL.Path != "/health"
		})),
		gin.Recovery(),
		cors(),
	)

	router.GET("/health", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"status": "UP", "service": "account-checking"})
	})
	router.GET("/api/v1/debug/chaos", getChaos)
	router.PUT("/api/v1/debug/chaos", putChaos)
	router.GET("/api/v1/banks", listBanks)

	api := router.Group("/api/v1")
	api.Use(chaosGate())
	api.POST("/account/inquire", inquire)

	port := getenv("PORT", "8083")
	if err := router.Run(":" + port); err != nil {
		panic(err)
	}
}

func serviceName() string {
	if name := os.Getenv("OTEL_SERVICE_NAME"); name != "" {
		return name
	}
	return "account-checking"
}

func listBanks(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"banks": banks})
}

func inquire(c *gin.Context) {
	var req struct {
		BankCode      string `json:"bankCode"`
		AccountNumber string `json:"accountNumber"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, problem("INVALID_JSON", http.StatusBadRequest, false,
			"Request body must be JSON.", "Send bankCode and accountNumber."))
		return
	}
	bankCode := strings.TrimSpace(req.BankCode)
	accountNumber := digits(req.AccountNumber)
	bankName, known := bankName(bankCode)
	if !known {
		c.JSON(http.StatusBadRequest, problem("UNKNOWN_BANK", http.StatusBadRequest, false,
			"Bank code is not in the sandbox directory.", "Choose a bank from the list."))
		return
	}
	if len(accountNumber) != 10 {
		c.JSON(http.StatusUnprocessableEntity, problem("INVALID_ACCOUNT", http.StatusUnprocessableEntity, false,
			"Account number must be 10 digits.", "Check the number with the recipient."))
		return
	}
	found, ok := directory[key(bankCode, accountNumber)]
	if !ok {
		c.JSON(http.StatusUnprocessableEntity, gin.H{
			"error":         "INVALID_ACCOUNT",
			"message":       "Destination account was not found at " + bankName + ".",
			"status":        http.StatusUnprocessableEntity,
			"retryable":     false,
			"valid":         false,
			"accountStatus": "NOT_FOUND",
			"bankCode":      bankCode,
			"bankName":      bankName,
			"accountNumber": accountNumber,
			"suggestion":    "Use one of the sample accounts, or confirm the number.",
		})
		return
	}
	if found.Status != "ACTIVE" {
		c.JSON(http.StatusUnprocessableEntity, gin.H{
			"error":         "ACCOUNT_INACTIVE",
			"message":       "Destination account is not active.",
			"status":        http.StatusUnprocessableEntity,
			"retryable":     false,
			"valid":         false,
			"accountStatus": found.Status,
			"bankCode":      found.BankCode,
			"bankName":      found.BankName,
			"accountNumber": found.AccountNumber,
			"suggestion":    "Closed accounts cannot receive BI-Fast or real-time transfers.",
		})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"bankCode":       found.BankCode,
		"bankName":       found.BankName,
		"accountNumber":  found.AccountNumber,
		"accountName":    found.AccountName,
		"status":         found.Status,
		"valid":          true,
		"proxySupported": true,
	})
}

func getChaos(c *gin.Context) {
	chaosMu.RLock()
	body := snapshot()
	chaosMu.RUnlock()
	c.JSON(http.StatusOK, body)
}

func putChaos(c *gin.Context) {
	var incoming chaosState
	if err := c.ShouldBindJSON(&incoming); err != nil {
		c.JSON(http.StatusBadRequest, problem("INVALID_JSON", http.StatusBadRequest, false,
			"Chaos body must be JSON.", "Send latencyMs, forceError, and randomFailureRate."))
		return
	}
	if incoming.LatencyMs < 0 || incoming.LatencyMs > 15000 {
		c.JSON(http.StatusBadRequest, problem("INVALID_CHAOS_CONFIG", http.StatusBadRequest, false,
			"latencyMs must be between 0 and 15000.", "Lower the latency slider."))
		return
	}
	if incoming.RandomFailureRate < 0 || incoming.RandomFailureRate > 1 {
		c.JSON(http.StatusBadRequest, problem("INVALID_CHAOS_CONFIG", http.StatusBadRequest, false,
			"randomFailureRate must be between 0 and 1.", "Use 0 or 0.1."))
		return
	}
	if incoming.ForceError != nil {
		trimmed := strings.TrimSpace(*incoming.ForceError)
		if trimmed == "" {
			incoming.ForceError = nil
		} else if !contains(allowedFaults, trimmed) {
			c.JSON(http.StatusBadRequest, problem("INVALID_CHAOS_CONFIG", http.StatusBadRequest, false,
				"Unsupported forceError: "+trimmed, "Choose a fault from allowedErrors."))
			return
		} else {
			incoming.ForceError = &trimmed
		}
	}
	chaosMu.Lock()
	chaos.LatencyMs = incoming.LatencyMs
	chaos.ForceError = incoming.ForceError
	chaos.RandomFailureRate = incoming.RandomFailureRate
	body := snapshot()
	chaosMu.Unlock()
	c.JSON(http.StatusOK, body)
}

func chaosGate() gin.HandlerFunc {
	return func(c *gin.Context) {
		chaosMu.RLock()
		latency := chaos.LatencyMs
		force := chaos.ForceError
		rate := chaos.RandomFailureRate
		chaosMu.RUnlock()

		if latency > 0 {
			time.Sleep(time.Duration(latency) * time.Millisecond)
		}
		var code string
		if force != nil {
			code = *force
		} else if rate > 0 && rand.Float64() < rate {
			code = allowedFaults[rand.IntN(len(allowedFaults))]
		}
		if code == "" {
			c.Next()
			return
		}
		status, body := fault(code)
		c.AbortWithStatusJSON(status, body)
	}
}

func fault(code string) (int, gin.H) {
	switch code {
	case "INVALID_ACCOUNT":
		return http.StatusUnprocessableEntity, problem("INVALID_ACCOUNT", http.StatusUnprocessableEntity, false,
			"Simulated invalid destination account.", "Check the account number, or clear the inquiry fault.")
	case "BANK_MAINTENANCE":
		return http.StatusServiceUnavailable, problem("BANK_MAINTENANCE", http.StatusServiceUnavailable, true,
			"Destination bank is in maintenance.", "Sistem BI-Fast tujuan sedang maintenance, coba gunakan Real-time Online.")
	case "RATE_LIMIT":
		return http.StatusTooManyRequests, problem("RATE_LIMIT", http.StatusTooManyRequests, true,
			"Account inquiry is rate limited.", "Wait a moment before running another name check.")
	default:
		return http.StatusInternalServerError, problem("CHAOS_UNKNOWN", http.StatusInternalServerError, true,
			"Unknown inquiry fault.", "Clear the lab fault and retry.")
	}
}

func snapshot() chaosState {
	return chaosState{
		LatencyMs:         chaos.LatencyMs,
		ForceError:        chaos.ForceError,
		RandomFailureRate: chaos.RandomFailureRate,
		AllowedErrors:     allowedFaults,
	}
}

func problem(code string, status int, retryable bool, message, suggestion string) gin.H {
	return gin.H{
		"error":      code,
		"message":    message,
		"status":     status,
		"retryable":  retryable,
		"valid":      false,
		"suggestion": suggestion,
	}
}

func bankName(code string) (string, bool) {
	for _, item := range banks {
		if item.Code == code {
			return item.Name, true
		}
	}
	return "", false
}

func digits(value string) string {
	var b strings.Builder
	for _, r := range value {
		if r >= '0' && r <= '9' {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func contains(values []string, needle string) bool {
	for _, value := range values {
		if value == needle {
			return true
		}
	}
	return false
}

func cors() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("Access-Control-Allow-Origin", "*")
		c.Header("Access-Control-Allow-Headers", "Content-Type, X-Simulation-Mode")
		c.Header("Access-Control-Allow-Methods", "GET,POST,PUT,OPTIONS")
		if c.Request.Method == http.MethodOptions {
			c.AbortWithStatus(http.StatusNoContent)
			return
		}
		c.Next()
	}
}

func getenv(name, fallback string) string {
	value := strings.TrimSpace(os.Getenv(name))
	if value == "" {
		return fallback
	}
	return value
}
